/**
 * REPAIR.ai - Main Entry Point
 * 
 * The full autonomous repair system.
 */

import { loadConfig, DEFAULT_SAFETY_CONFIG } from './config.js';
import { eventBus } from './event-bus.js';
import { ObservationLayer } from './observation/index.js';
import { MCPRuntime } from './mcp/index.js';
import { ReasoningEngine } from './reasoning/index.js';
import { ActionPlanner } from './planner/index.js';
import { ExecutionSandbox } from './sandbox/index.js';
import { MemoryStore } from './memory/index.js';
import { createTransparencyServer } from './ui/index.js';
import {
    FailureSignal,
    StructuredEvidence,
    Hypothesis,
    Action,
    ActionOutcome,
} from './types/index.js';

export class REPAIRSystem {
    private config = loadConfig();
    private observation: ObservationLayer;
    private mcp: MCPRuntime;
    private reasoning: ReasoningEngine;
    private planner: ActionPlanner;
    private sandbox: ExecutionSandbox;
    private memory: MemoryStore;
    private uiServer?: ReturnType<typeof createTransparencyServer>;
    private lastSignal?: FailureSignal;  // Store for re-repair on adversarial injection
    private isRepairRunning = false;     // Prevent concurrent repairs

    constructor(options: {
        dbPath?: string;
        projectDir?: string;
        enableUI?: boolean;
        uiPort?: number;
    } = {}) {
        // Initialize all layers
        this.observation = new ObservationLayer();

        this.mcp = new MCPRuntime({
            maxAttempts: this.config.safety.maxAttempts,
            safetyConfig: {
                ...DEFAULT_SAFETY_CONFIG,
                sandboxTimeoutMs: this.config.safety.sandboxTimeoutMs,
                maxAttempts: this.config.safety.maxAttempts,
                maxHypotheses: this.config.safety.maxHypotheses,
            },
            enableAdversarial: true,
            projectPath: options.projectDir || process.cwd(),
        });

        this.reasoning = new ReasoningEngine(
            this.config.llm.geminiApiKey,
            this.config.llm.groqApiKey,
            this.config.llm.primary
        );

        this.planner = new ActionPlanner(this.reasoning.getLLMClient());

        this.sandbox = new ExecutionSandbox({
            workDir: options.projectDir || process.cwd(),
            timeoutMs: this.config.safety.sandboxTimeoutMs,
        });

        this.memory = new MemoryStore(options.dbPath || ':memory:');

        // Register components with MCP runtime
        this.registerComponents();

        // Start UI if enabled
        if (options.enableUI !== false) {
            this.startUI(options.uiPort || this.config.ui.port);
        }

        // Listen for adversarial requests from UI (button clicks)
        eventBus.on('adversarial:requested', async (request) => {
            console.log(`\n🎯 Adversarial request from UI: ${request.type}`);

            // First, create the event object (without triggering callback yet)
            const { v4: uuid } = await import('uuid');
            const event = {
                id: uuid(),
                type: request.type as any,
                description: request.description || `Injected ${request.type}`,
                payload: (request.payload || {}) as Record<string, unknown>,
                timestamp: Date.now(),
                injectedBy: 'judge' as const,
            };

            // FIRST: Modify the project files with the bug
            await this.mcp.injectAdversarialBug(event);

            // THEN: Inject the event (this triggers onInjection callback)
            // The file is now already modified, so npm install will fail
            await this.mcp.getAdversarialHandler().inject(
                event.type,
                event.description,
                event.payload,
                event.injectedBy
            );
        });

        // Listen for adversarial injections to trigger re-repair
        this.mcp.getAdversarialHandler().onInjection(async (event) => {
            console.log(`\n⚡ Adversarial event received: ${event.description}`);

            // If repair is not running and we have a previous signal, restart repair
            if (!this.isRepairRunning && this.lastSignal) {
                console.log('🔄 Triggering new repair cycle for adversarial injection...\n');

                // Small delay to let the file modification complete
                await new Promise(resolve => setTimeout(resolve, 500));

                // Reset MCP runtime state for fresh repair cycle
                // This is crucial so UI shows new hypothesis tournament
                this.mcp.reset('Fix adversarial injection');

                // Delete node_modules so npm install actually checks package.json
                // Without this, cached packages prevent detecting the injected bug
                const { execSync } = await import('child_process');
                const path = await import('path');
                const fs = await import('fs');
                const nodeModulesPath = path.join(this.lastSignal.projectPath || '', 'node_modules');
                if (fs.existsSync(nodeModulesPath)) {
                    console.log('🗑️ Removing node_modules to test adversarial injection...');
                    fs.rmSync(nodeModulesPath, { recursive: true, force: true });
                }

                // Re-capture the actual build error from the project
                let freshBuildLog = '';
                try {
                    execSync('npm install', {
                        cwd: this.lastSignal.projectPath,
                        stdio: 'pipe',
                    });
                    // If npm install succeeds, no need to repair
                    console.log('✅ Project is already fixed, no repair needed');
                    return;
                } catch (err: unknown) {
                    const error = err as { stderr?: Buffer; stdout?: Buffer };
                    freshBuildLog = error.stderr?.toString() || error.stdout?.toString() || 'npm install failed';
                }

                // Create new signal with fresh error log
                const newSignal: FailureSignal = {
                    ...this.lastSignal,
                    buildLog: freshBuildLog,
                };

                // Run repair again with fresh state
                this.repair(newSignal).catch(err => {
                    console.error('Re-repair failed:', err);
                });
            }
        });
    }

    /**
     * Register all components with the MCP runtime
     */
    private registerComponents(): void {
        // Hypothesis generator
        this.mcp.registerHypothesisGenerator(
            async (evidence: StructuredEvidence, rejected: Hypothesis[]) => {
                // Check memory for similar past issues
                const pastFixes = await this.memory.findSuccessfulFixes(
                    evidence.classification.primary,
                    3
                );

                if (pastFixes.length > 0) {
                    console.log(`  💾 Found ${pastFixes.length} similar past fixes in memory`);
                }

                return this.reasoning.generateHypotheses(evidence, rejected);
            }
        );

        // Action planner - with project context
        this.mcp.registerActionPlanner(
            async (hypothesis: Hypothesis, evidence: StructuredEvidence) => {
                // Read project files to give LLM context
                let projectContext: {
                    packageJson?: string;
                    tsConfig?: string;
                    relevantFiles?: { path: string; content: string }[];
                } | undefined;

                const projectDir = this.sandbox.getTelemetry().workDir;
                if (projectDir) {
                    const fs = await import('fs/promises');
                    const path = await import('path');

                    try {
                        const packageJsonPath = path.join(projectDir, 'package.json');
                        projectContext = {
                            packageJson: await fs.readFile(packageJsonPath, 'utf-8'),
                        };
                        console.log('  📁 Loaded project package.json for context');
                    } catch {
                        // No package.json
                    }

                    try {
                        const tsconfigPath = path.join(projectDir, 'tsconfig.json');
                        if (projectContext) {
                            projectContext.tsConfig = await fs.readFile(tsconfigPath, 'utf-8');
                        }
                    } catch {
                        // No tsconfig.json
                    }

                    // Load relevant source files for TypeScript errors
                    try {
                        const srcDir = path.join(projectDir, 'src');
                        const srcFiles = await fs.readdir(srcDir).catch(() => []);
                        const relevantFiles: { path: string; content: string }[] = [];

                        for (const file of srcFiles) {
                            if (file.endsWith('.ts') && !file.endsWith('.d.ts')) {
                                const filePath = path.join(srcDir, file);
                                const content = await fs.readFile(filePath, 'utf-8');
                                relevantFiles.push({ path: filePath, content });
                            }
                        }

                        if (relevantFiles.length > 0) {
                            if (!projectContext) projectContext = {};
                            projectContext.relevantFiles = relevantFiles;
                            console.log(`  📁 Loaded ${relevantFiles.length} source files for context`);
                        }
                    } catch {
                        // No src directory or error reading files
                    }
                }

                return this.planner.plan(hypothesis, evidence, projectContext);
            }
        );

        // Action executor
        this.mcp.registerActionExecutor(
            async (action: Action) => {
                return this.sandbox.execute(action);
            }
        );

        // Reflection module
        this.mcp.registerReflectionModule(
            async (hypothesis: Hypothesis, outcome: ActionOutcome) => {
                // Store in memory
                await this.memory.store({
                    hypothesis,
                    action: this.mcp.getStateManager().getState().currentAction!,
                    outcome,
                    evidenceIds: hypothesis.supportingEvidence.map(e => e.id),
                    successfulFix: outcome.type === 'success' ? hypothesis.suggestedFix : undefined,
                });

                return this.reasoning.reflectOnOutcome(hypothesis, outcome);
            }
        );

        // Re-observer (CRITICAL for closing perception-action loop)
        // "The agent closes the perception–action loop by re-observing the system state after every intervention."
        this.mcp.registerReObserver(
            async (projectPath: string) => {
                const { execSync } = await import('child_process');

                try {
                    // Re-run build to see if errors changed
                    execSync('npm run build', {
                        cwd: projectPath,
                        encoding: 'utf-8',
                        stdio: 'pipe',
                        timeout: 30000,
                    });

                    // Build succeeded! Return null to signal success
                    console.log('   ✅ Build now succeeds!');
                    return null;

                } catch (error: any) {
                    const buildLog = error.stdout + '\n' + error.stderr;
                    console.log('   📋 Build still failing, capturing new errors...');

                    // Create new failure signal with fresh errors
                    const newSignal: FailureSignal = {
                        projectPath,
                        buildLog,
                        exitCode: error.status || 1,
                        command: 'npm run build',
                        environment: {
                            node: process.version,
                            platform: process.platform,
                        },
                    };

                    // Re-observe with fresh evidence
                    const layer = new ObservationLayer();
                    return layer.observe(newSignal);
                }
            }
        );
    }

    /**
     * Start the transparency UI
     */
    private startUI(port: number): void {
        this.uiServer = createTransparencyServer(port, this.mcp, this.memory);
        this.uiServer.server.listen(port, () => {
            console.log(`\n🖥️  Transparency UI: http://localhost:${port}\n`);
        });
    }

    /**
     * Run repair on a failure signal
     */
    async repair(signal: FailureSignal): Promise<{
        success: boolean;
        terminationReason: string;
        attempts: number;
        hypothesis?: Hypothesis;
        fix?: string;
    }> {
        // Track repair state for adversarial re-triggering
        this.isRepairRunning = true;
        this.lastSignal = signal;

        console.log('\n' + '═'.repeat(60));
        console.log('  REPAIR.ai - AUTONOMOUS REPAIR SYSTEM');
        console.log('═'.repeat(60) + '\n');

        // Initialize sandbox
        await this.sandbox.initialize(signal.projectPath || process.cwd());

        // Step 1: Observe
        console.log('📡 OBSERVATION LAYER: Processing failure signal...');
        const evidence = await this.observation.observe(signal);
        console.log(`   ✓ Extracted ${evidence.evidence.length} pieces of evidence`);
        console.log(`   ✓ Primary failure: ${evidence.classification.primary}`);
        console.log(`   ✓ Confidence: ${(evidence.confidenceBounds.minConfidence * 100).toFixed(1)}% - ${(evidence.confidenceBounds.maxConfidence * 100).toFixed(1)}%`);

        // Step 2: Run MCP control loop
        console.log('\n🧠 MCP RUNTIME: Starting cognitive loop...\n');
        const result = await this.mcp.repair(evidence);

        // Step 3: Handle result
        if (result.success) {
            console.log('\n' + '═'.repeat(60));
            console.log('  ✅ REPAIR SUCCESSFUL');
            if (result.fix) {
                console.log(`  📝 Fixed: ${result.fix}`);
            }
            console.log('═'.repeat(60));
            this.sandbox.commit();
        } else {
            console.log('\n' + '═'.repeat(60));
            console.log('  ❌ REPAIR FAILED: ' + result.terminationReason);
            console.log('═'.repeat(60));
            await this.sandbox.revert();
        }

        // Print stats
        const memStats = await this.memory.getStats();
        console.log(`\n📊 Memory: ${memStats.totalEntries} entries, ${(memStats.successRate * 100).toFixed(1)}% success rate`);

        // Mark repair as complete - allows adversarial re-triggers
        this.isRepairRunning = false;

        return {
            success: result.success,
            terminationReason: result.terminationReason,
            attempts: result.attemptCount,
            hypothesis: result.finalHypothesis,
            fix: result.fix,
        };
    }

    /**
     * Inject an adversarial event (for testing)
     */
    injectAdversarial(type: string, description: string): void {
        this.mcp.getAdversarialHandler().inject(type as any, description, {}, 'demo');
    }

    /**
     * Get current state
     */
    getState() {
        return this.mcp.getStateManager().getState();
    }

    /**
     * Get tournament state
     */
    getTournament() {
        return this.reasoning.getTournamentState();
    }

    /**
     * Get memory stats
     */
    getMemoryStats() {
        return this.memory.getStats();
    }

    /**
     * Shutdown gracefully
     */
    async shutdown(): Promise<void> {
        await this.sandbox.reset();
        this.memory.close();
        if (this.uiServer) {
            this.uiServer.server.close();
            this.uiServer.wsServer.close();
        }
    }
}

// Export all modules
export { loadConfig, DEFAULT_SAFETY_CONFIG } from './config.js';
export { eventBus } from './event-bus.js';
export { ObservationLayer } from './observation/index.js';
export { MCPRuntime, AgentStateManager, SafetySystem } from './mcp/index.js';
export { ReasoningEngine, LLMClient, HypothesisTournament } from './reasoning/index.js';
export { ActionPlanner, SemanticDiffGenerator } from './planner/index.js';
export { ExecutionSandbox } from './sandbox/index.js';
export { MemoryStore } from './memory/index.js';
export { createTransparencyServer } from './ui/index.js';
export * from './types/index.js';

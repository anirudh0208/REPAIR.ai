/**
 * REPAIR.ai - MCP Agent Runtime
 * 
 * THE HEART OF THE SYSTEM.
 * 
 * This is the cognitive control plane that:
 * - Maintains agent coherence across time
 * - Preserves reasoning context
 * - Enforces action gating
 * - Prevents loops and regressions
 * - Orchestrates all layers
 * 
 * This is NOT a while-loop. This is an AGENT RUNTIME.
 */

import { v4 as uuid } from 'uuid';
import {
    FailureSignal,
    StructuredEvidence,
    Hypothesis,
    Action,
    ActionOutcome,
    SafetyConfig,
    TerminationReason,
    AdversarialEvent,
} from '../types/index.js';
import { eventBus } from '../event-bus.js';
import { AgentStateManager } from './state.js';
import { LoopPrevention } from './loop-prevention.js';
import { ToolGating } from './tool-gating.js';
import { SafetySystem } from './safety.js';
import { AdversarialHandler } from './adversarial-handler.js';
import { DEFAULT_SAFETY_CONFIG } from '../config.js';

export interface MCPRuntimeConfig {
    maxAttempts: number;
    safetyConfig: SafetyConfig;
    enableAdversarial: boolean;
    projectPath?: string;  // For adversarial injection
}

export interface RepairResult {
    success: boolean;
    terminationReason: TerminationReason;
    attemptCount: number;
    finalHypothesis?: Hypothesis;
    fix?: string;  // Description of what was fixed
    timeline: { timestamp: number; event: string; details: string }[];
}

type HypothesisGenerator = (evidence: StructuredEvidence, rejected: Hypothesis[]) => Promise<Hypothesis[]>;
type ActionPlanner = (hypothesis: Hypothesis, evidence: StructuredEvidence) => Promise<Action>;
type ActionExecutor = (action: Action) => Promise<ActionOutcome>;
type ReflectionModule = (hypothesis: Hypothesis, outcome: ActionOutcome) => Promise<{
    newConfidence: number;
    shouldReject: boolean;
    rejectionReason?: string;
    insights: string;
}>;
// CRITICAL: Re-observer to close the perception-action loop
type ReObserver = (projectPath: string) => Promise<StructuredEvidence | null>;

export class MCPRuntime {
    private stateManager: AgentStateManager;
    private loopPrevention: LoopPrevention;
    private toolGating: ToolGating;
    private safety: SafetySystem;
    private adversarial: AdversarialHandler;
    private config: MCPRuntimeConfig;

    // External components (injected)
    private hypothesisGenerator?: HypothesisGenerator;
    private actionPlanner?: ActionPlanner;
    private actionExecutor?: ActionExecutor;
    private reflectionModule?: ReflectionModule;
    private reObserver?: ReObserver;  // CRITICAL: Re-observe after each action
    private awaitingRegeneration: boolean = false;  // Flag to skip termination when regenerating

    constructor(config: Partial<MCPRuntimeConfig> = {}) {
        this.config = {
            maxAttempts: config.maxAttempts || 10,
            safetyConfig: config.safetyConfig || DEFAULT_SAFETY_CONFIG,
            enableAdversarial: config.enableAdversarial ?? true,
            projectPath: config.projectPath,  // For adversarial injection
        };

        this.stateManager = new AgentStateManager('Restore system correctness', this.config.maxAttempts);
        this.loopPrevention = new LoopPrevention();
        this.toolGating = new ToolGating(this.config.safetyConfig);
        this.safety = new SafetySystem(this.config.safetyConfig);
        this.adversarial = new AdversarialHandler();
        this.awaitingRegeneration = false;  // Track when we're awaiting hypothesis regeneration

        // Setup adversarial injection handler
        if (this.config.enableAdversarial) {
            this.adversarial.onInjection(async (event) => {
                await this.handleAdversarialEvent(event);
            });
        }

        eventBus.emit('repair:started', { goal: 'Restore system correctness', timestamp: Date.now() });
    }

    /**
     * Register the hypothesis generator
     */
    registerHypothesisGenerator(generator: HypothesisGenerator): void {
        this.hypothesisGenerator = generator;
    }

    /**
     * Register the action planner
     */
    registerActionPlanner(planner: ActionPlanner): void {
        this.actionPlanner = planner;
    }

    /**
     * Register the action executor
     */
    registerActionExecutor(executor: ActionExecutor): void {
        this.actionExecutor = executor;
    }

    /**
     * Register the reflection module
     */
    registerReflectionModule(module: ReflectionModule): void {
        this.reflectionModule = module;
    }

    /**
     * Register the re-observer (CRITICAL for closing perception-action loop)
     */
    registerReObserver(observer: ReObserver): void {
        this.reObserver = observer;
    }

    /**
     * Main repair loop - this is where the magic happens
     */
    async repair(evidence: StructuredEvidence): Promise<RepairResult> {
        console.log('\n🔧 REPAIR.ai - Starting autonomous repair...\n');

        // Validate components are registered
        if (!this.hypothesisGenerator || !this.actionPlanner || !this.actionExecutor || !this.reflectionModule) {
            throw new Error('All components must be registered before repair');
        }

        const timeline: { timestamp: number; event: string; details: string }[] = [];
        let successfulFix: string | undefined;

        const addToTimeline = (event: string, details: string) => {
            timeline.push({ timestamp: Date.now(), event, details });
        };

        addToTimeline('repair_started', `Processing ${evidence.evidence.length} pieces of evidence`);

        // Main cognitive loop
        while (!this.stateManager.isComplete()) {
            // Check termination conditions
            const terminationCheck = this.checkTermination();
            if (terminationCheck) {
                this.stateManager.complete(terminationCheck);
                addToTimeline('terminated', terminationCheck);
                break;
            }

            // Check for adversarial events
            if (this.adversarial.hasPendingEvents()) {
                const events = this.adversarial.getPendingEvents();
                for (const event of events) {
                    addToTimeline('adversarial_injection', event.description);
                    // Re-observe after adversarial injection
                    // In a real system, this would re-run observation
                }
            }

            // STEP 1: Generate hypotheses if needed
            const state = this.stateManager.getState();
            if (state.activeHypotheses.length === 0) {
                console.log('🧠 Generating hypotheses...');
                addToTimeline('hypothesis_generation', 'Generating competing hypotheses');

                const hypotheses = await this.hypothesisGenerator(
                    evidence,
                    this.stateManager.getState().rejectedHypotheses
                );

                // Filter out hypotheses too similar to rejected ones
                const filteredHypotheses = hypotheses.filter(h => {
                    const check = this.loopPrevention.isTooSimilarToRejected(
                        h,
                        this.stateManager.getState().rejectedHypotheses
                    );
                    if (check.isSimilar) {
                        console.log(`  ⚠️ Filtered hypothesis similar to rejected: ${h.description.slice(0, 50)}...`);
                    }
                    return !check.isSimilar;
                });

                if (filteredHypotheses.length === 0) {
                    this.stateManager.complete('no_viable_hypotheses');
                    addToTimeline('terminated', 'No viable hypotheses remaining');
                    break;
                }

                this.stateManager.addHypotheses(filteredHypotheses);
                this.awaitingRegeneration = false;  // Clear flag after successful regeneration
                console.log(`  ✓ Generated ${filteredHypotheses.length} hypotheses`);
            }

            // STEP 2: Select leader hypothesis
            const leader = this.stateManager.getLeader();
            if (!leader) {
                this.stateManager.complete('no_viable_hypotheses');
                addToTimeline('terminated', 'No leader hypothesis');
                break;
            }

            console.log(`\n🎯 Testing hypothesis: ${leader.description.slice(0, 60)}...`);
            console.log(`   Confidence: ${(leader.confidence * 100).toFixed(1)}%`);
            addToTimeline('hypothesis_selected', leader.description);

            // STEP 3: Plan action
            console.log('📋 Planning action...');
            const action = await this.actionPlanner(leader, evidence);

            // STEP 4: Validate action with safety system
            const safetyCheck = this.safety.validate(action);
            if (!safetyCheck.safe) {
                console.log('  ❌ Action blocked by safety system');
                for (const v of safetyCheck.violations) {
                    console.log(`     - ${v.description}`);
                }
                this.stateManager.rejectHypothesis(leader.id, 'Safety violation');
                addToTimeline('action_blocked', 'Safety system blocked action');
                continue;
            }

            // Check loop prevention
            const loopCheck = this.loopPrevention.shouldBlock(leader, action);
            if (loopCheck.blocked) {
                console.log(`  ⚠️ Loop prevention: ${loopCheck.reason}`);
                this.stateManager.rejectHypothesis(leader.id, loopCheck.reason!);
                addToTimeline('loop_prevented', loopCheck.reason!);
                continue;
            }

            // Check tool gating
            const gatingCheck = this.toolGating.isAllowed(action);
            if (!gatingCheck.allowed) {
                console.log(`  ❌ Action not allowed: ${gatingCheck.reason}`);
                this.stateManager.rejectHypothesis(leader.id, gatingCheck.reason!);
                addToTimeline('action_gated', gatingCheck.reason!);
                continue;
            }

            // STEP 5: Execute action
            console.log('⚡ Executing action...');
            this.stateManager.setCurrentAction(action);
            this.toolGating.recordExecution(action.type);
            addToTimeline('action_executed', action.description);

            const outcome = await this.actionExecutor(action);
            this.stateManager.recordOutcome(outcome);
            this.loopPrevention.recordAttempt(leader, action, outcome);

            console.log(`   Result: ${outcome.type}`);

            // STEP 6: Handle outcome
            if (outcome.type === 'success') {
                console.log('\n✅ SUCCESS! Repair complete.');
                successfulFix = action.description;
                this.stateManager.confirmHypothesis(leader.id);
                this.stateManager.complete('success', action.description);
                addToTimeline('success', `Fixed: ${action.description}`);
                break;
            }

            // STEP 7: Reflect on failure
            console.log('🔍 Reflecting on outcome...');
            addToTimeline('reflection', 'Analyzing failure');

            const reflection = await this.reflectionModule(leader, outcome);

            // Update hypothesis based on reflection
            if (reflection.shouldReject) {
                console.log(`   Rejecting hypothesis: ${reflection.rejectionReason}`);
                this.stateManager.rejectHypothesis(leader.id, reflection.rejectionReason!);
                addToTimeline('hypothesis_rejected', reflection.rejectionReason!);
            } else {
                console.log(`   Updating confidence: ${(leader.confidence * 100).toFixed(1)}% → ${(reflection.newConfidence * 100).toFixed(1)}%`);
                this.stateManager.updateHypothesis(leader.id, {
                    confidence: reflection.newConfidence,
                    status: 'active',
                    rationale: reflection.insights,
                });
                addToTimeline('confidence_updated', `New confidence: ${(reflection.newConfidence * 100).toFixed(1)}%`);
            }

            // STEP 8: RE-OBSERVE (CRITICAL for closing perception-action loop)
            // "The agent closes the perception–action loop by re-observing the system state after every intervention."
            if (this.reObserver && this.config.projectPath) {
                console.log('👁️  Re-observing system state...');
                addToTimeline('re_observation', 'Re-running build to capture new errors');

                const newEvidence = await this.reObserver(this.config.projectPath);
                if (newEvidence) {
                    // Update evidence with NEW build output
                    evidence = newEvidence;
                    console.log(`   📋 New evidence: ${newEvidence.evidence.length} items, primary: ${newEvidence.classification.primary}`);
                    addToTimeline('evidence_updated', `${newEvidence.evidence.length} new evidence items`);

                    // Clear hypotheses to regenerate with new evidence
                    this.stateManager.clearActiveHypotheses();

                    // CRITICAL: Also clear rejected hypotheses so we can generate fresh ones
                    // The old rejected hypotheses were for OLD evidence, not relevant anymore
                    this.stateManager.clearRejectedHypotheses();

                    // Reset loop prevention for new evidence
                    this.loopPrevention.reset();

                    // Set flag to skip termination check on next iteration
                    this.awaitingRegeneration = true;

                    console.log('   🔄 Context cleared - regenerating hypotheses with fresh evidence');
                }
            }

            // Check if we should halt due to warnings
            if (this.safety.shouldHalt()) {
                console.log('⚠️ Too many warnings - halting for human review');
                this.stateManager.complete('human_intervention_requested');
                addToTimeline('halted', 'Too many warnings');
                break;
            }
        }

        // Build result
        const finalState = this.stateManager.getState();
        return {
            success: finalState.terminationReason === 'success',
            terminationReason: finalState.terminationReason!,
            attemptCount: finalState.attemptNumber,
            finalHypothesis: finalState.tournamentState.leader || undefined,
            fix: successfulFix,
            timeline,
        };
    }

    /**
     * Check termination conditions
     */
    private checkTermination(): TerminationReason | null {
        if (this.stateManager.isMaxAttemptsReached()) {
            return 'max_attempts_exceeded';
        }

        // Skip this check if we're awaiting regeneration after re-observation
        if (this.awaitingRegeneration) {
            return null;
        }

        if (!this.stateManager.hasViableHypotheses() &&
            this.stateManager.getState().attemptNumber > 0) {
            return 'no_viable_hypotheses';
        }

        return null;
    }

    /**
     * Handle adversarial event injection - ACTUALLY modifies project files!
     */
    private async handleAdversarialEvent(event: AdversarialEvent): Promise<void> {
        console.log(`\n⚔️ ADVERSARIAL INJECTION: ${event.description}`);

        // Get project path from config (set during repair)
        const projectPath = this.config.projectPath || process.cwd();
        console.log(`  📂 Project path for injection: ${projectPath}`);

        // Try to inject real bugs based on event type
        try {
            const fs = await import('fs');
            const path = await import('path');
            const pkgPath = path.join(projectPath, 'package.json');
            console.log(`  📄 package.json path: ${pkgPath}`);

            if (fs.existsSync(pkgPath)) {
                const pkgContent = fs.readFileSync(pkgPath, 'utf-8');
                const pkg = JSON.parse(pkgContent);

                switch (event.type) {
                    case 'new_failure':
                        // Inject a typo in an existing dependency
                        if (pkg.dependencies && pkg.dependencies.lodash) {
                            pkg.dependencies.lodsh = pkg.dependencies.lodash;
                            delete pkg.dependencies.lodash;
                            console.log('  💥 Injected lodash → lodsh typo');
                        } else if (pkg.dependencies) {
                            pkg.dependencies.breking_pakage = '^1.0.0';
                            console.log('  💥 Injected fake broken dependency');
                        }
                        break;

                    case 'flaky_test':
                        // Add a dependency that doesn't exist
                        pkg.dependencies = pkg.dependencies || {};
                        pkg.dependencies['nonexistent-flaky-pkg'] = '^2.0.0';
                        console.log('  💥 Injected nonexistent package');
                        break;

                    case 'dependency_break':
                        // Replace axios with typo axois
                        pkg.dependencies = pkg.dependencies || {};
                        if (pkg.dependencies.axios) {
                            delete pkg.dependencies.axios;
                        }
                        pkg.dependencies.axois = '^1.6.0';  // Typo for axios
                        console.log('  💥 Injected axios → axois typo');
                        break;

                    default:
                        console.log('  ℹ️ No file modification for this event type');
                }

                fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 4));
                console.log('  ✅ Adversarial injection applied to package.json');
            }
        } catch (err) {
            console.log('  ⚠️ Could not inject bug into files:', err);
        }

        // Take a snapshot
        this.stateManager.snapshot('adversarial_injection', event.description);

        // Mark as handled
        this.adversarial.markHandled(event.id, 'Injected real failure - re-evaluating');
    }

    /**
     * Get the adversarial handler for external injection
     */
    getAdversarialHandler(): AdversarialHandler {
        return this.adversarial;
    }

    /**
     * Get state manager for external queries
     */
    getStateManager(): AgentStateManager {
        return this.stateManager;
    }

    /**
     * Get safety system
     */
    getSafetySystem(): SafetySystem {
        return this.safety;
    }

    /**
     * Get loop prevention stats
     */
    getLoopPreventionStats() {
        return this.loopPrevention.getStats();
    }

    /**
     * Reset the runtime for a new repair
     */
    reset(goal: string = 'Restore system correctness'): void {
        this.stateManager = new AgentStateManager(goal, this.config.maxAttempts);
        this.loopPrevention.clear();
        this.safety.reset();
        this.adversarial.clear();
    }

    /**
     * Public method to inject adversarial bugs into project files
     * Called by the RE-PAIR system when adversarial button is clicked
     */
    async injectAdversarialBug(event: AdversarialEvent): Promise<void> {
        await this.handleAdversarialEvent(event);
    }
}

// Export individual components
export { AgentStateManager } from './state.js';
export { LoopPrevention } from './loop-prevention.js';
export { ToolGating } from './tool-gating.js';
export { SafetySystem } from './safety.js';
export { AdversarialHandler, ADVERSARIAL_SCENARIOS } from './adversarial-handler.js';

/**
 * REPAIR.ai - Execution Sandbox
 * 
 * Isolated execution environment for testing fixes.
 * All changes are applied in isolation and can be reverted.
 */

import { exec } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';
import { v4 as uuid } from 'uuid';
import {
    Action,
    ActionOutcome,
    ActionOutcomeType,
    Evidence,
} from '../types/index.js';
import { eventBus } from '../event-bus.js';

interface SandboxConfig {
    workDir: string;
    timeoutMs: number;
    cleanupOnExit: boolean;
}

interface ExecutionResult {
    exitCode: number;
    stdout: string;
    stderr: string;
    durationMs: number;
}

export class ExecutionSandbox {
    private config: SandboxConfig;
    private backups: Map<string, string> = new Map();
    private isInitialized: boolean = false;

    constructor(config: Partial<SandboxConfig> = {}) {
        this.config = {
            workDir: config.workDir || process.cwd(),
            timeoutMs: config.timeoutMs || 60000,
            cleanupOnExit: config.cleanupOnExit ?? true,
        };
    }

    /**
     * Initialize sandbox with project directory
     */
    async initialize(projectDir: string): Promise<void> {
        this.config.workDir = projectDir;
        this.isInitialized = true;
        this.backups.clear();
    }

    /**
     * Execute an action in the sandbox
     */
    async execute(action: Action): Promise<ActionOutcome> {
        if (!this.isInitialized) {
            throw new Error('Sandbox not initialized');
        }

        const startTime = Date.now();
        let outcome: ActionOutcomeType = 'error';
        let stdout = '';
        let stderr = '';
        let exitCode = 1;
        const newEvidence: Evidence[] = [];

        try {
            // Step 1: Apply file changes
            await this.applyChanges(action);

            // Step 2: Execute commands
            for (const command of action.commands) {
                console.log(`    🏃 Running: ${command}`);
                const result = await this.runCommand(command);
                stdout += result.stdout + '\n';
                stderr += result.stderr + '\n';
                exitCode = result.exitCode;

                // If command failed, stop execution
                if (exitCode !== 0) {
                    console.log(`    ❌ Command failed with exit code ${exitCode}`);
                    break;
                }
            }

            // Step 3: VERIFY BUILD SUCCESS (CRITICAL)
            // CI doesn't care about npm install - it cares about BUILD passing
            // Run npm run build to verify the fix actually works
            if (exitCode === 0) {
                console.log('    🔨 Verifying build success...');
                try {
                    const buildResult = await this.runCommand('npm run build');
                    stdout += '\n--- BUILD VERIFICATION ---\n' + buildResult.stdout;
                    stderr += buildResult.stderr;
                    exitCode = buildResult.exitCode;

                    if (exitCode === 0) {
                        outcome = 'success';
                        console.log('    ✅ Build verification PASSED');
                    } else {
                        // Build still fails - this is a new_failure
                        outcome = 'new_failure';
                        console.log('    ⚠️ Build still failing - new errors detected');
                    }
                } catch (error: any) {
                    // Build command failed
                    stdout += '\n--- BUILD VERIFICATION ---\n' + (error.stdout || '');
                    stderr += error.stderr || String(error);
                    exitCode = error.status || 1;
                    outcome = 'new_failure';
                    console.log('    ⚠️ Build still failing - continuing repair loop');
                }
            } else {
                // Action command failed
                outcome = this.analyzeFailure(stdout, stderr, exitCode);
            }

        } catch (error) {
            stderr = String(error);
            outcome = 'error';
            console.log(`    ❌ Execution error: ${error}`);
        }

        // Create outcome object
        const actionOutcome: ActionOutcome = {
            actionId: action.id,
            hypothesisId: action.hypothesisId,
            type: outcome,
            exitCode,
            stdout,
            stderr,
            durationMs: Date.now() - startTime,
            newEvidence,
            timestamp: Date.now(),
        };

        eventBus.emit('action:completed', actionOutcome);
        return actionOutcome;
    }

    /**
     * Apply file changes (with backup)
     */
    private async applyChanges(action: Action): Promise<void> {
        const appliedChanges: { file: string; before: string; after: string; explanation: string }[] = [];

        for (const change of action.changes) {
            const filePath = path.isAbsolute(change.file)
                ? change.file
                : path.join(this.config.workDir, change.file);

            // Backup existing file
            let beforeContent = '';
            try {
                beforeContent = await fs.readFile(filePath, 'utf-8');
                this.backups.set(filePath, beforeContent);
            } catch {
                // File doesn't exist yet
                this.backups.set(filePath, '');
            }

            // Apply change
            if (change.after) {
                await fs.mkdir(path.dirname(filePath), { recursive: true });
                await fs.writeFile(filePath, change.after, 'utf-8');
                console.log(`    📝 Modified: ${change.file}`);

                // Track the change for diff display
                appliedChanges.push({
                    file: change.file,
                    before: beforeContent,
                    after: change.after,
                    explanation: change.explanation || 'File modified',
                });
            }
        }

        // Emit event for UI diff display
        if (appliedChanges.length > 0) {
            eventBus.emit('fileChanges:applied' as any, {
                actionId: action.id,
                changes: appliedChanges,
                timestamp: Date.now(),
            });
        }
    }


    /**
     * Run a command with timeout
     */
    private runCommand(command: string): Promise<ExecutionResult> {
        return new Promise((resolve) => {
            const startTime = Date.now();

            const child = exec(command, {
                cwd: this.config.workDir,
                timeout: this.config.timeoutMs,
                maxBuffer: 10 * 1024 * 1024, // 10MB
            }, (error, stdout, stderr) => {
                resolve({
                    exitCode: error?.code || (error ? 1 : 0),
                    stdout: stdout || '',
                    stderr: stderr || '',
                    durationMs: Date.now() - startTime,
                });
            });

            // Handle timeout
            setTimeout(() => {
                child.kill('SIGTERM');
            }, this.config.timeoutMs);
        });
    }

    /**
     * Analyze failure type from output
     */
    private analyzeFailure(stdout: string, stderr: string, exitCode: number): ActionOutcomeType {
        const combined = stdout + stderr;

        // Check for same error patterns (failure not fixed)
        if (combined.includes('ERESOLVE') || combined.includes('peer dep')) {
            return 'same_failure';
        }

        // Check for new errors
        if (combined.includes('Error:') || combined.includes('error TS')) {
            // If error message is different from before, it's a new failure
            return 'new_failure';
        }

        // Check for flaky indicators
        if (combined.includes('timeout') || combined.includes('intermittent')) {
            return 'flaky';
        }

        // Check for timeout
        if (exitCode === 124 || combined.includes('timed out')) {
            return 'timeout';
        }

        return 'same_failure';
    }

    /**
     * Revert all changes
     */
    async revert(): Promise<void> {
        for (const [filePath, content] of this.backups) {
            if (content === '') {
                // File was created, delete it
                try {
                    await fs.unlink(filePath);
                } catch {
                    // Ignore
                }
            } else {
                // Restore original content
                await fs.writeFile(filePath, content, 'utf-8');
            }
        }
        this.backups.clear();
        console.log('    ↩️ Changes reverted');
    }

    /**
     * Commit changes (clear backups, keep changes)
     */
    commit(): void {
        this.backups.clear();
        console.log('    ✓ Changes committed');
    }

    /**
     * Get execution telemetry
     */
    getTelemetry(): {
        workDir: string;
        backupCount: number;
        isInitialized: boolean;
    } {
        return {
            workDir: this.config.workDir,
            backupCount: this.backups.size,
            isInitialized: this.isInitialized,
        };
    }

    /**
     * Reset sandbox state
     */
    async reset(): Promise<void> {
        if (this.config.cleanupOnExit) {
            await this.revert();
        }
        this.backups.clear();
        this.isInitialized = false;
    }
}

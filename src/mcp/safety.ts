/**
 * REPAIR.ai - Safety System
 * 
 * Enforces all safety constraints.
 * Safety is built into the architecture, not added as an afterthought.
 */

import { Action, SafetyConfig, SafetyViolation } from '../types/index.js';
import { eventBus } from '../event-bus.js';

export class SafetySystem {
    private config: SafetyConfig;
    private violations: SafetyViolation[] = [];
    private warningCount: number = 0;
    private maxWarningsBeforeHalt: number = 10;

    constructor(config: SafetyConfig) {
        this.config = config;
    }

    /**
     * Validate an action before execution
     */
    validate(action: Action): {
        safe: boolean;
        violations: SafetyViolation[];
        warnings: string[];
    } {
        const violations: SafetyViolation[] = [];
        const warnings: string[] = [];

        // Check file paths
        for (const change of action.changes) {
            // Block system files
            if (this.isSystemPath(change.file)) {
                violations.push({
                    type: 'path_violation',
                    description: `Attempted to modify system file: ${change.file}`,
                    attemptedAction: action,
                    timestamp: Date.now(),
                });
            }

            // Block files outside project (if whitelist set)
            if (this.config.whitelistedPaths.length > 0) {
                const isAllowed = this.config.whitelistedPaths.some(p =>
                    change.file.startsWith(p)
                );
                if (!isAllowed) {
                    violations.push({
                        type: 'path_violation',
                        description: `File outside allowed paths: ${change.file}`,
                        attemptedAction: action,
                        timestamp: Date.now(),
                    });
                }
            }

            // Warn on large changes
            const changeSize = Math.abs(change.after.length - change.before.length);
            if (changeSize > 10000) {
                warnings.push(`Large change detected in ${change.file}: ${changeSize} characters`);
            }
        }

        // Check commands
        for (const cmd of action.commands) {
            // Block dangerous commands
            if (this.isDangerousCommand(cmd)) {
                violations.push({
                    type: 'command_violation',
                    description: `Dangerous command blocked: ${cmd}`,
                    attemptedAction: action,
                    timestamp: Date.now(),
                });
            }

            // Check whitelist
            const baseCmd = this.extractBaseCommand(cmd);
            if (!this.config.whitelistedCommands.includes(baseCmd)) {
                violations.push({
                    type: 'command_violation',
                    description: `Command not whitelisted: ${baseCmd}`,
                    attemptedAction: action,
                    timestamp: Date.now(),
                });
            }
        }

        // Check blast radius
        if (action.blastRadius === 'broad') {
            warnings.push('Action has broad blast radius - consider breaking into smaller steps');
        }

        // Check risk level
        if (action.riskLevel === 'high') {
            warnings.push('High-risk action - extra caution advised');
        }

        // Record violations
        for (const v of violations) {
            this.violations.push(v);
            eventBus.emit('safety:violation', v);
        }

        // Record warnings
        for (const w of warnings) {
            this.warningCount++;
            eventBus.emit('safety:warning', w);
        }

        return {
            safe: violations.length === 0,
            violations,
            warnings,
        };
    }

    /**
     * Check if too many warnings have accumulated
     */
    shouldHalt(): boolean {
        return this.warningCount >= this.maxWarningsBeforeHalt;
    }

    /**
     * Check if path is a system path
     */
    private isSystemPath(path: string): boolean {
        const systemPatterns = [
            /^\/etc\//,
            /^\/usr\//,
            /^\/bin\//,
            /^\/sbin\//,
            /^C:\\Windows/i,
            /^C:\\Program Files/i,
            /node_modules\//,
            /\.git\//,
        ];

        return systemPatterns.some(p => p.test(path));
    }

    /**
     * Check if command is dangerous
     */
    private isDangerousCommand(cmd: string): boolean {
        const dangerousPatterns = [
            /rm\s+(-rf?|--recursive|--force)/i,
            /del\s+\/[sfq]/i,
            /rmdir\s+\/s/i,
            /format\s+/i,
            /mkfs\./i,
            /dd\s+if=/i,
            />\s*\/dev\/(s|h)d/,
            /chmod\s+777/,
            /curl.*\|\s*(ba)?sh/i,
            /wget.*\|\s*(ba)?sh/i,
            /sudo\s+/,
            /su\s+-/,
            /shutdown/i,
            /reboot/i,
            /init\s+0/,
        ];

        return dangerousPatterns.some(p => p.test(cmd));
    }

    /**
     * Extract base command from command string
     */
    private extractBaseCommand(cmd: string): string {
        // Handle npx/npm run/yarn commands
        if (cmd.startsWith('npx ')) {
            return 'npx';
        }
        if (cmd.startsWith('npm ')) {
            return 'npm';
        }
        if (cmd.startsWith('yarn ')) {
            return 'yarn';
        }
        if (cmd.startsWith('pnpm ')) {
            return 'pnpm';
        }

        // Get first word
        return cmd.split(/\s+/)[0].toLowerCase();
    }

    /**
     * Create a sandboxed version of an action
     */
    sandbox(action: Action): Action {
        // Remove any dangerous commands
        const safeCommands = action.commands.filter(cmd => !this.isDangerousCommand(cmd));

        // Add timeout to commands
        const timedCommands = safeCommands.map(cmd => {
            // Don't add timeout if already present
            if (cmd.includes('timeout') || cmd.includes('gtimeout')) {
                return cmd;
            }
            // Add platform-appropriate timeout
            const timeoutSec = Math.floor(this.config.sandboxTimeoutMs / 1000);
            return `timeout ${timeoutSec} ${cmd}`;
        });

        return {
            ...action,
            commands: timedCommands,
            isReversible: true, // Force reversibility in sandbox
        };
    }

    /**
     * Get all violations
     */
    getViolations(): SafetyViolation[] {
        return [...this.violations];
    }

    /**
     * Get violation count by type
     */
    getViolationSummary(): Record<string, number> {
        const summary: Record<string, number> = {};
        for (const v of this.violations) {
            summary[v.type] = (summary[v.type] || 0) + 1;
        }
        return summary;
    }

    /**
     * Clear violations and warnings
     */
    reset(): void {
        this.violations = [];
        this.warningCount = 0;
    }

    /**
     * Update configuration
     */
    updateConfig(updates: Partial<SafetyConfig>): void {
        Object.assign(this.config, updates);
    }

    /**
     * Get current configuration
     */
    getConfig(): SafetyConfig {
        return { ...this.config };
    }
}

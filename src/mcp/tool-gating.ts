/**
 * REPAIR.ai - Tool Gating System
 * 
 * Controls which actions the agent can take.
 * Implements whitelisting, rate limiting, and blast radius calculation.
 */

import { Action, ActionType, SafetyConfig } from '../types/index.js';
import { eventBus } from '../event-bus.js';

interface RateLimitEntry {
    count: number;
    windowStart: number;
}

export class ToolGating {
    private safetyConfig: SafetyConfig;
    private rateLimits: Map<ActionType, RateLimitEntry> = new Map();
    private rateWindowMs: number = 60000; // 1 minute window
    private maxActionsPerWindow: number = 20;

    constructor(safetyConfig: SafetyConfig) {
        this.safetyConfig = safetyConfig;
    }

    /**
     * Check if an action is allowed
     */
    isAllowed(action: Action): {
        allowed: boolean;
        reason?: string;
        requiresApproval?: boolean;
    } {
        // Check destructive actions
        if (this.isDestructive(action) && !this.safetyConfig.enableDestructiveActions) {
            return {
                allowed: false,
                reason: 'Destructive actions are disabled',
            };
        }

        // Check file path whitelist
        const pathViolation = this.checkPathWhitelist(action);
        if (pathViolation) {
            return {
                allowed: false,
                reason: pathViolation,
            };
        }

        // Check command whitelist
        const commandViolation = this.checkCommandWhitelist(action);
        if (commandViolation) {
            return {
                allowed: false,
                reason: commandViolation,
            };
        }

        // Check rate limits
        if (this.isRateLimited(action.type)) {
            return {
                allowed: false,
                reason: 'Rate limit exceeded for this action type',
            };
        }

        // Check blast radius
        if (action.blastRadius === 'broad') {
            if (this.safetyConfig.humanApprovalRequired) {
                return {
                    allowed: true,
                    requiresApproval: true,
                    reason: 'Broad blast radius requires human approval',
                };
            }
        }

        // Check risk level
        if (action.riskLevel === 'high') {
            if (this.safetyConfig.humanApprovalRequired) {
                return {
                    allowed: true,
                    requiresApproval: true,
                    reason: 'High-risk action requires human approval',
                };
            }
        }

        return { allowed: true };
    }

    /**
     * Record an action execution (for rate limiting)
     */
    recordExecution(actionType: ActionType): void {
        const now = Date.now();
        const entry = this.rateLimits.get(actionType);

        if (!entry || now - entry.windowStart > this.rateWindowMs) {
            this.rateLimits.set(actionType, { count: 1, windowStart: now });
        } else {
            entry.count++;
        }
    }

    /**
     * Check if action type is rate limited
     */
    private isRateLimited(actionType: ActionType): boolean {
        const now = Date.now();
        const entry = this.rateLimits.get(actionType);

        if (!entry) return false;
        if (now - entry.windowStart > this.rateWindowMs) return false;

        return entry.count >= this.maxActionsPerWindow;
    }

    /**
     * Check if action is destructive
     */
    private isDestructive(action: Action): boolean {
        // File deletions
        for (const change of action.changes) {
            if (change.after === '' && change.before !== '') {
                return true;
            }
        }

        // Dangerous commands
        const dangerousPatterns = [
            /rm\s+-rf/i,
            /del\s+\/s/i,
            /format/i,
            /drop\s+database/i,
            /truncate/i,
        ];

        for (const cmd of action.commands) {
            for (const pattern of dangerousPatterns) {
                if (pattern.test(cmd)) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Check file path whitelist
     */
    private checkPathWhitelist(action: Action): string | null {
        if (this.safetyConfig.whitelistedPaths.length === 0) {
            return null; // No restrictions if whitelist is empty
        }

        for (const change of action.changes) {
            const isAllowed = this.safetyConfig.whitelistedPaths.some(
                allowed => change.file.startsWith(allowed)
            );

            if (!isAllowed) {
                eventBus.emit('safety:violation', {
                    type: 'path_violation',
                    description: `File path not in whitelist: ${change.file}`,
                    attemptedAction: action,
                    timestamp: Date.now(),
                });
                return `File path not allowed: ${change.file}`;
            }
        }

        return null;
    }

    /**
     * Check command whitelist
     */
    private checkCommandWhitelist(action: Action): string | null {
        for (const cmd of action.commands) {
            const baseCommand = cmd.split(/\s+/)[0].toLowerCase();

            if (!this.safetyConfig.whitelistedCommands.includes(baseCommand)) {
                eventBus.emit('safety:violation', {
                    type: 'command_violation',
                    description: `Command not in whitelist: ${baseCommand}`,
                    attemptedAction: action,
                    timestamp: Date.now(),
                });
                return `Command not allowed: ${baseCommand}`;
            }
        }

        return null;
    }

    /**
     * Calculate blast radius for an action
     */
    calculateBlastRadius(action: Action): 'minimal' | 'localized' | 'broad' {
        // File count
        const fileCount = action.changes.length;

        // Check for config files
        const hasConfigChanges = action.changes.some(c =>
            c.file.includes('package.json') ||
            c.file.includes('tsconfig') ||
            c.file.includes('.config') ||
            c.file.includes('.env')
        );

        // Check change size
        const totalLines = action.changes.reduce((sum, c) => {
            const beforeLines = c.before.split('\n').length;
            const afterLines = c.after.split('\n').length;
            return sum + Math.abs(afterLines - beforeLines) +
                this.countDifferentLines(c.before, c.after);
        }, 0);

        if (hasConfigChanges || fileCount > 5 || totalLines > 100) {
            return 'broad';
        }

        if (fileCount > 2 || totalLines > 30) {
            return 'localized';
        }

        return 'minimal';
    }

    /**
     * Count different lines between two strings
     */
    private countDifferentLines(before: string, after: string): number {
        const beforeLines = before.split('\n');
        const afterLines = after.split('\n');
        let diff = 0;

        const maxLen = Math.max(beforeLines.length, afterLines.length);
        for (let i = 0; i < maxLen; i++) {
            if (beforeLines[i] !== afterLines[i]) {
                diff++;
            }
        }

        return diff;
    }

    /**
     * Assess risk level for an action
     */
    assessRiskLevel(action: Action): 'low' | 'medium' | 'high' {
        let riskScore = 0;

        // Destructive actions
        if (this.isDestructive(action)) {
            riskScore += 50;
        }

        // Blast radius
        const blastRadius = this.calculateBlastRadius(action);
        if (blastRadius === 'broad') riskScore += 30;
        else if (blastRadius === 'localized') riskScore += 15;

        // Commands
        if (action.commands.length > 0) {
            riskScore += 10;
        }

        // Config file changes
        const hasConfigChanges = action.changes.some(c =>
            c.file.includes('package.json') || c.file.includes('config')
        );
        if (hasConfigChanges) riskScore += 20;

        if (riskScore >= 50) return 'high';
        if (riskScore >= 25) return 'medium';
        return 'low';
    }

    /**
     * Update safety config
     */
    updateConfig(config: Partial<SafetyConfig>): void {
        Object.assign(this.safetyConfig, config);
    }

    /**
     * Get current config
     */
    getConfig(): SafetyConfig {
        return { ...this.safetyConfig };
    }
}

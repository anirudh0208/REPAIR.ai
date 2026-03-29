/**
 * REPAIR.ai - Loop Prevention System
 * 
 * Prevents infinite loops, repeated failures, and unproductive cycles.
 * This is a critical safety component.
 */

import { Hypothesis, Action, ActionOutcome } from '../types/index.js';
import { eventBus } from '../event-bus.js';

interface AttemptRecord {
    hypothesisId: string;
    actionType: string;
    actionHash: string;
    outcome: ActionOutcome['type'];
    timestamp: number;
}

interface SimilarityMatch {
    hypothesisId: string;
    similarity: number;
    outcome: ActionOutcome['type'];
    timestamp: number;
}

export class LoopPrevention {
    private attemptHistory: AttemptRecord[] = [];
    private hypothesisSimilarityThreshold: number = 0.85;
    private maxSimilarAttempts: number = 5;  // Increased from 2 to allow more iterative fixes
    private stagnationWindow: number = 5; // Check last N attempts for stagnation
    private stagnationThreshold: number = 0.1; // Confidence change threshold

    /**
     * Record an action attempt
     */
    recordAttempt(hypothesis: Hypothesis, action: Action, outcome: ActionOutcome): void {
        this.attemptHistory.push({
            hypothesisId: hypothesis.id,
            actionType: action.type,
            actionHash: this.hashAction(action),
            outcome: outcome.type,
            timestamp: Date.now(),
        });
    }

    /**
     * Reset attempt history (used when evidence changes significantly)
     */
    reset(): void {
        this.attemptHistory = [];
    }

    /**
     * Check if an action should be blocked
     */
    shouldBlock(hypothesis: Hypothesis, action: Action): {
        blocked: boolean;
        reason?: string;
    } {
        // Check for exact action repetition
        const exactMatch = this.findExactMatch(action);
        if (exactMatch) {
            return {
                blocked: true,
                reason: `Action already attempted with outcome: ${exactMatch.outcome}`,
            };
        }

        // Check for similar hypothesis attempts
        const similarAttempts = this.findSimilarAttempts(hypothesis);
        const failedSimilar = similarAttempts.filter(a =>
            a.outcome === 'same_failure' || a.outcome === 'new_failure'
        );

        if (failedSimilar.length >= this.maxSimilarAttempts) {
            return {
                blocked: true,
                reason: `Similar hypotheses have failed ${failedSimilar.length} times`,
            };
        }

        // Check for confidence stagnation (spinning wheels)
        if (this.detectStagnation()) {
            eventBus.emit('safety:warning', 'Confidence stagnation detected - consider alternative approaches');
        }

        return { blocked: false };
    }

    /**
     * Check if a hypothesis is too similar to a rejected one
     */
    isTooSimilarToRejected(hypothesis: Hypothesis, rejectedHypotheses: Hypothesis[]): {
        isSimilar: boolean;
        matchingHypothesis?: Hypothesis;
        similarity?: number;
    } {
        for (const rejected of rejectedHypotheses) {
            const similarity = this.calculateSimilarity(hypothesis, rejected);
            if (similarity >= this.hypothesisSimilarityThreshold) {
                return {
                    isSimilar: true,
                    matchingHypothesis: rejected,
                    similarity,
                };
            }
        }
        return { isSimilar: false };
    }

    /**
     * Find exact action match in history
     */
    private findExactMatch(action: Action): AttemptRecord | undefined {
        const hash = this.hashAction(action);
        return this.attemptHistory.find(a => a.actionHash === hash);
    }

    /**
     * Find similar hypothesis attempts
     */
    private findSimilarAttempts(hypothesis: Hypothesis): AttemptRecord[] {
        // Simple approach: compare by category and description keywords
        const keywords = this.extractKeywords(hypothesis.description);

        return this.attemptHistory.filter(record => {
            // For now, just check if same hypothesis ID
            return record.hypothesisId === hypothesis.id;
        });
    }

    /**
     * Calculate similarity between hypotheses
     */
    private calculateSimilarity(h1: Hypothesis, h2: Hypothesis): number {
        // Category match
        const categoryMatch = h1.category === h2.category ? 0.4 : 0;

        // Keyword similarity
        const k1 = this.extractKeywords(h1.description);
        const k2 = this.extractKeywords(h2.description);
        const intersection = k1.filter(k => k2.includes(k)).length;
        const union = new Set([...k1, ...k2]).size;
        const keywordSimilarity = union > 0 ? (intersection / union) * 0.4 : 0;

        // Evidence overlap
        const e1 = new Set(h1.supportingEvidence.map(e => e.id));
        const e2 = new Set(h2.supportingEvidence.map(e => e.id));
        const evidenceIntersection = [...e1].filter(e => e2.has(e)).length;
        const evidenceUnion = new Set([...e1, ...e2]).size;
        const evidenceSimilarity = evidenceUnion > 0 ? (evidenceIntersection / evidenceUnion) * 0.2 : 0;

        return categoryMatch + keywordSimilarity + evidenceSimilarity;
    }

    /**
     * Extract keywords from text
     */
    private extractKeywords(text: string): string[] {
        return text
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, '')
            .split(/\s+/)
            .filter(w => w.length > 3)
            .filter(w => !['this', 'that', 'with', 'from', 'have', 'been'].includes(w));
    }

    /**
     * Hash an action for comparison
     */
    private hashAction(action: Action): string {
        const significant = {
            type: action.type,
            changes: action.changes.map(c => ({
                file: c.file,
                beforeHash: this.simpleHash(c.before),
                afterHash: this.simpleHash(c.after),
            })),
        };
        return JSON.stringify(significant);
    }

    /**
     * Simple string hash
     */
    private simpleHash(str: string): string {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash.toString(16);
    }

    /**
     * Detect confidence stagnation
     */
    private detectStagnation(): boolean {
        // This would check if confidence scores aren't changing meaningfully
        // For now, return false - this needs integration with state manager
        return false;
    }

    /**
     * Get attempt statistics
     */
    getStats(): {
        totalAttempts: number;
        successfulAttempts: number;
        failedAttempts: number;
        uniqueHypotheses: number;
    } {
        const successful = this.attemptHistory.filter(a =>
            a.outcome === 'success' || a.outcome === 'partial_success'
        ).length;

        const uniqueHypotheses = new Set(this.attemptHistory.map(a => a.hypothesisId)).size;

        return {
            totalAttempts: this.attemptHistory.length,
            successfulAttempts: successful,
            failedAttempts: this.attemptHistory.length - successful,
            uniqueHypotheses,
        };
    }

    /**
     * Clear history
     */
    clear(): void {
        this.attemptHistory = [];
    }
}

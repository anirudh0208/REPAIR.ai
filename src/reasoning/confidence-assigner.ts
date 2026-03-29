/**
 * REPAIR.ai - Confidence Assigner
 * 
 * Assigns and updates confidence scores using Bayesian reasoning.
 * Makes confidence meaningful, not arbitrary.
 */

import {
    Hypothesis,
    Evidence,
    ActionOutcome,
    ConfidencePoint,
} from '../types/index.js';

interface ConfidenceUpdate {
    newConfidence: number;
    reason: string;
    delta: number;
}

export class ConfidenceAssigner {
    // Prior probabilities for different outcome types
    private readonly OUTCOME_LIKELIHOODS = {
        success: 1.0,        // If we succeeded, hypothesis was correct
        partial_success: 0.7, // Likely correct but incomplete
        same_failure: 0.3,    // Probably wrong
        new_failure: 0.2,     // Might have introduced issues
        flaky: 0.5,           // Uncertain
        timeout: 0.4,         // Might be unrelated
        error: 0.3,           // Likely wrong
    };

    /**
     * Update confidence based on action outcome
     */
    updateFromOutcome(
        hypothesis: Hypothesis,
        outcome: ActionOutcome
    ): ConfidenceUpdate {
        const prior = hypothesis.confidence;
        const likelihood = this.OUTCOME_LIKELIHOODS[outcome.type];

        // Simplified Bayesian update
        // P(H|E) ∝ P(E|H) * P(H)
        const unnormalized = likelihood * prior;

        // Normalize to keep in [0, 1] range
        // We use a sigmoid-like function to prevent extremes
        const newConfidence = this.normalize(unnormalized, prior, outcome.type);

        const delta = newConfidence - prior;
        const direction = delta > 0 ? 'increased' : delta < 0 ? 'decreased' : 'unchanged';

        return {
            newConfidence,
            reason: `Confidence ${direction} from ${(prior * 100).toFixed(1)}% to ${(newConfidence * 100).toFixed(1)}% based on ${outcome.type} outcome`,
            delta,
        };
    }

    /**
     * Update confidence based on new evidence
     */
    updateFromEvidence(
        hypothesis: Hypothesis,
        evidence: Evidence
    ): ConfidenceUpdate {
        const prior = hypothesis.confidence;

        // Calculate evidence alignment
        const alignment = this.calculateAlignment(hypothesis, evidence);

        // Update based on alignment
        let newConfidence: number;
        if (alignment > 0) {
            // Supporting evidence
            newConfidence = prior + (1 - prior) * alignment * evidence.confidence * 0.2;
        } else if (alignment < 0) {
            // Contradicting evidence
            newConfidence = prior + prior * alignment * evidence.confidence * 0.2;
        } else {
            newConfidence = prior;
        }

        newConfidence = Math.max(0.01, Math.min(0.99, newConfidence));
        const delta = newConfidence - prior;

        return {
            newConfidence,
            reason: `Evidence ${alignment > 0 ? 'supports' : alignment < 0 ? 'contradicts' : 'is neutral to'} hypothesis`,
            delta,
        };
    }

    /**
     * Calculate alignment between hypothesis and evidence
     */
    private calculateAlignment(hypothesis: Hypothesis, evidence: Evidence): number {
        // Perfect category match
        if (evidence.category === hypothesis.category) {
            return 1.0;
        }

        // Related categories
        const related: Record<string, string[]> = {
            'dependency_conflict': ['dependency_missing'],
            'type_error': ['compilation_error'],
            'test_assertion': ['test_timeout', 'test_flaky'],
            'runtime_error': ['race_condition'],
        };

        if (related[hypothesis.category]?.includes(evidence.category)) {
            return 0.5;
        }

        // Contradictory categories
        const contradictory: Record<string, string[]> = {
            'dependency_conflict': ['type_error', 'test_assertion'],
            'compilation_error': ['runtime_error', 'network_error'],
            'environment_issue': ['test_assertion'],
        };

        if (contradictory[hypothesis.category]?.includes(evidence.category)) {
            return -0.5;
        }

        return 0;
    }

    /**
     * Normalize confidence after update
     */
    private normalize(
        unnormalized: number,
        prior: number,
        outcomeType: ActionOutcome['type']
    ): number {
        // Prevent extreme confidence changes
        const maxChange = outcomeType === 'success' ? 0.5 : 0.3;

        let newConfidence: number;

        if (unnormalized > prior) {
            // Increasing - cap the increase
            newConfidence = Math.min(prior + maxChange, unnormalized);
        } else {
            // Decreasing - cap the decrease
            newConfidence = Math.max(prior - maxChange, unnormalized);
        }

        // Keep in valid range
        return Math.max(0.01, Math.min(0.99, newConfidence));
    }

    /**
     * Apply decay to confidence over time (prevents stagnation)
     */
    applyDecay(hypothesis: Hypothesis, attemptsSinceUpdate: number): ConfidenceUpdate {
        const decayRate = 0.05;
        const decay = Math.min(decayRate * attemptsSinceUpdate, 0.2);
        const newConfidence = Math.max(0.1, hypothesis.confidence - decay);

        return {
            newConfidence,
            reason: `Confidence decayed due to ${attemptsSinceUpdate} attempts without improvement`,
            delta: newConfidence - hypothesis.confidence,
        };
    }

    /**
     * Compare two hypotheses for ranking
     */
    compare(a: Hypothesis, b: Hypothesis): number {
        // Primary: confidence
        if (Math.abs(a.confidence - b.confidence) > 0.05) {
            return b.confidence - a.confidence;
        }

        // Secondary: amount of supporting evidence
        const aSupport = a.supportingEvidence.length;
        const bSupport = b.supportingEvidence.length;
        if (aSupport !== bSupport) {
            return bSupport - aSupport;
        }

        // Tertiary: fewer contradictions
        return a.contradictingEvidence.length - b.contradictingEvidence.length;
    }

    /**
     * Check if hypothesis should be rejected
     */
    shouldReject(hypothesis: Hypothesis): { reject: boolean; reason?: string } {
        // Too low confidence
        if (hypothesis.confidence < 0.15) {
            return { reject: true, reason: 'Confidence too low (<15%)' };
        }

        // Too many test failures
        if (hypothesis.testCount >= 3 && hypothesis.confidence < 0.4) {
            return { reject: true, reason: 'Failed 3 tests with low confidence' };
        }

        // High contradiction ratio
        const contradictionRatio = hypothesis.contradictingEvidence.length /
            (hypothesis.supportingEvidence.length + 1);
        if (contradictionRatio > 2) {
            return { reject: true, reason: 'Too many contradicting evidence' };
        }

        return { reject: false };
    }

    /**
     * Generate confidence explanation for UI
     */
    explainConfidence(hypothesis: Hypothesis): string {
        const parts: string[] = [];

        parts.push(`Confidence: ${(hypothesis.confidence * 100).toFixed(1)}%`);
        parts.push(`Supporting evidence: ${hypothesis.supportingEvidence.length}`);
        parts.push(`Contradicting evidence: ${hypothesis.contradictingEvidence.length}`);
        parts.push(`Tests run: ${hypothesis.testCount}`);

        if (hypothesis.confidenceHistory.length > 1) {
            const first = hypothesis.confidenceHistory[0];
            const last = hypothesis.confidenceHistory[hypothesis.confidenceHistory.length - 1];
            const change = last.value - first.value;
            parts.push(`Confidence change: ${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}%`);
        }

        return parts.join('\n');
    }
}

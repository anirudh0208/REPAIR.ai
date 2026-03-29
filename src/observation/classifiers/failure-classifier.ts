/**
 * REPAIR.ai - Failure Classifier
 * 
 * Rule-based failure categorization.
 * NO ML - pure deterministic classification.
 */

import { Evidence, FailureCategory } from '../../types/index.js';

interface ClassificationResult {
    category: FailureCategory;
    confidence: number;
    reasoning: string;
}

export class FailureClassifier {
    /**
     * Classify a set of evidence into primary failure category
     */
    classify(evidence: Evidence[]): ClassificationResult {
        if (evidence.length === 0) {
            return {
                category: 'unknown',
                confidence: 0,
                reasoning: 'No evidence provided',
            };
        }

        // Count categories weighted by confidence
        const categoryScores = new Map<FailureCategory, number>();

        for (const e of evidence) {
            const current = categoryScores.get(e.category) || 0;
            categoryScores.set(e.category, current + e.confidence);
        }

        // Find highest scoring category
        let maxCategory: FailureCategory = 'unknown';
        let maxScore = 0;

        for (const [category, score] of categoryScores) {
            if (score > maxScore) {
                maxScore = score;
                maxCategory = category;
            }
        }

        // Calculate confidence based on concentration of evidence
        const totalScore = Array.from(categoryScores.values()).reduce((a, b) => a + b, 0);
        const confidence = totalScore > 0 ? maxScore / totalScore : 0;

        return {
            category: maxCategory,
            confidence,
            reasoning: this.generateReasoning(maxCategory, evidence),
        };
    }

    /**
     * Get all category distributions
     */
    getDistribution(evidence: Evidence[]): { category: FailureCategory; score: number; percentage: number }[] {
        const categoryScores = new Map<FailureCategory, number>();

        for (const e of evidence) {
            const current = categoryScores.get(e.category) || 0;
            categoryScores.set(e.category, current + e.confidence);
        }

        const totalScore = Array.from(categoryScores.values()).reduce((a, b) => a + b, 0);

        return Array.from(categoryScores.entries())
            .map(([category, score]) => ({
                category,
                score,
                percentage: totalScore > 0 ? (score / totalScore) * 100 : 0,
            }))
            .sort((a, b) => b.score - a.score);
    }

    /**
     * Check if evidence suggests flaky behavior
     */
    isLikelyFlaky(evidence: Evidence[]): { isFlaky: boolean; probability: number; reason: string } {
        const flakyCategories: FailureCategory[] = ['test_flaky', 'race_condition', 'test_timeout'];

        const flakyEvidence = evidence.filter(e => flakyCategories.includes(e.category));
        const flakyScore = flakyEvidence.reduce((sum, e) => sum + e.confidence, 0);
        const totalScore = evidence.reduce((sum, e) => sum + e.confidence, 0);

        const probability = totalScore > 0 ? flakyScore / totalScore : 0;

        return {
            isFlaky: probability > 0.3,
            probability,
            reason: flakyEvidence.length > 0
                ? `Found ${flakyEvidence.length} flakiness indicators`
                : 'No flakiness indicators found',
        };
    }

    /**
     * Generate human-readable reasoning for classification
     */
    private generateReasoning(category: FailureCategory, evidence: Evidence[]): string {
        const relevantEvidence = evidence.filter(e => e.category === category);
        const reasons: string[] = [];

        switch (category) {
            case 'dependency_conflict':
                reasons.push('Detected conflicting package versions');
                break;
            case 'dependency_missing':
                reasons.push('Required module or package not found');
                break;
            case 'type_error':
                reasons.push('TypeScript type checking failed');
                break;
            case 'compilation_error':
                reasons.push('Code failed to compile');
                break;
            case 'test_assertion':
                reasons.push('Test assertions did not pass');
                break;
            case 'test_timeout':
                reasons.push('Test exceeded time limit');
                break;
            case 'test_flaky':
                reasons.push('Test shows intermittent behavior');
                break;
            case 'runtime_error':
                reasons.push('Error occurred during execution');
                break;
            case 'race_condition':
                reasons.push('Timing-dependent failure detected');
                break;
            case 'environment_issue':
                reasons.push('Environment configuration problem');
                break;
            case 'resource_exhaustion':
                reasons.push('System resource limits exceeded');
                break;
            case 'network_error':
                reasons.push('Network connectivity issue');
                break;
            case 'permission_denied':
                reasons.push('Insufficient permissions');
                break;
            default:
                reasons.push('Unable to determine specific cause');
        }

        if (relevantEvidence.length > 0) {
            reasons.push(`Based on ${relevantEvidence.length} piece(s) of evidence`);
        }

        return reasons.join('. ');
    }

    /**
     * Get fix priority based on category
     */
    getFixPriority(category: FailureCategory): 'critical' | 'high' | 'medium' | 'low' {
        switch (category) {
            case 'compilation_error':
            case 'type_error':
                return 'critical'; // Nothing works without compilation
            case 'dependency_missing':
            case 'dependency_conflict':
                return 'high'; // Fundamental blockers
            case 'test_assertion':
            case 'runtime_error':
                return 'medium'; // Logic errors
            case 'test_flaky':
            case 'race_condition':
            case 'test_timeout':
                return 'low'; // Harder to fix, may need investigation
            default:
                return 'medium';
        }
    }
}

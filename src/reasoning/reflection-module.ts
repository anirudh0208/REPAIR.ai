/**
 * REPAIR.ai - Reflection Module
 * 
 * Analyzes why actions failed and extracts learnings.
 * This is what creates learning without retraining.
 */

import {
    Hypothesis,
    ActionOutcome,
    Evidence,
} from '../types/index.js';
import { LLMClient } from './llm-client.js';

interface ReflectionResult {
    newConfidence: number;
    shouldReject: boolean;
    rejectionReason?: string;
    insights: string;
    suggestedNextSteps: string[];
    evidenceToSeek: string[];
    counterfactual?: string; // What would have worked better
}

const REFLECTION_PROMPT = `You are REPAIR.ai's reflection module. Analyze why an action failed and provide insights.

Given:
- The hypothesis that was tested
- The action that was taken
- The outcome (failure details)

Provide:
1. Why did this fail?
2. Should we reject this hypothesis or update our confidence?
3. What should we try next?
4. What additional evidence would help?

Be honest about uncertainty. If you don't know, say so.`;

export class ReflectionModule {
    private llm: LLMClient;

    constructor(llm: LLMClient) {
        this.llm = llm;
    }

    /**
     * Reflect on an action outcome
     */
    async reflect(
        hypothesis: Hypothesis,
        outcome: ActionOutcome
    ): Promise<ReflectionResult> {
        // For successful outcomes, no reflection needed
        if (outcome.type === 'success') {
            return {
                newConfidence: 1.0,
                shouldReject: false,
                insights: 'Hypothesis confirmed correct',
                suggestedNextSteps: ['Repair complete'],
                evidenceToSeek: [],
            };
        }

        // For partial success, moderate update
        if (outcome.type === 'partial_success') {
            return {
                newConfidence: Math.min(hypothesis.confidence * 1.2, 0.9),
                shouldReject: false,
                insights: 'Partial fix worked - hypothesis likely correct but incomplete',
                suggestedNextSteps: ['Apply additional related fixes', 'Look for remaining issues'],
                evidenceToSeek: ['Check for related errors that may have been masked'],
            };
        }

        // For failures, use LLM to analyze
        const prompt = this.buildReflectionPrompt(hypothesis, outcome);

        try {
            const response = await this.llm.generateJSON<{
                analysis: string;
                confidence_adjustment: number;
                should_reject: boolean;
                rejection_reason?: string;
                insights: string;
                next_steps: string[];
                evidence_needed: string[];
                counterfactual?: string;
            }>(prompt, {
                systemPrompt: REFLECTION_PROMPT,
                temperature: 0.5,
            });

            // Calculate new confidence
            const adjustment = Math.max(-0.3, Math.min(0.3, response.confidence_adjustment));
            const newConfidence = Math.max(0.05, Math.min(0.95, hypothesis.confidence + adjustment));

            return {
                newConfidence,
                shouldReject: response.should_reject,
                rejectionReason: response.rejection_reason,
                insights: response.insights,
                suggestedNextSteps: response.next_steps || [],
                evidenceToSeek: response.evidence_needed || [],
                counterfactual: response.counterfactual,
            };
        } catch (error) {
            // Fallback to heuristic reflection
            return this.heuristicReflection(hypothesis, outcome);
        }
    }

    /**
     * Build the reflection prompt
     */
    private buildReflectionPrompt(
        hypothesis: Hypothesis,
        outcome: ActionOutcome
    ): string {
        const errorSummary = outcome.stderr
            ? outcome.stderr.slice(0, 500)
            : outcome.stdout.slice(0, 500);

        return `# Reflection Request

## Hypothesis Tested
Description: ${hypothesis.description}
Category: ${hypothesis.category}
Confidence before: ${(hypothesis.confidence * 100).toFixed(1)}%
Rationale: ${hypothesis.rationale}
Suggested fix: ${hypothesis.suggestedFix}

## Action Outcome
Type: ${outcome.type}
Exit code: ${outcome.exitCode}
Duration: ${outcome.durationMs}ms

## Error Output
\`\`\`
${errorSummary}
\`\`\`

## Task
Analyze why this failed and provide guidance.

Respond with JSON:
\`\`\`json
{
  "analysis": "Why did this action fail?",
  "confidence_adjustment": -0.15,
  "should_reject": false,
  "rejection_reason": null,
  "insights": "What we learned from this attempt",
  "next_steps": ["What to try next"],
  "evidence_needed": ["What additional info would help"],
  "counterfactual": "What would have worked better (if known)"
}
\`\`\`

The confidence_adjustment should be between -0.3 and +0.3.
Set should_reject to true only if the evidence CLEARLY contradicts the hypothesis.`;
    }

    /**
     * Fallback heuristic reflection
     */
    private heuristicReflection(
        hypothesis: Hypothesis,
        outcome: ActionOutcome
    ): ReflectionResult {
        let confidenceChange: number;
        let shouldReject = false;
        let rejectionReason: string | undefined;
        let insights: string;

        switch (outcome.type) {
            case 'same_failure':
                confidenceChange = -0.15;
                insights = 'Same failure persists - fix did not address root cause';
                // Allow more attempts for iterative fixes (e.g., fixing multiple typos)
                if (hypothesis.testCount >= 5) {
                    shouldReject = true;
                    rejectionReason = 'Multiple attempts failed to resolve issue';
                }
                break;

            case 'new_failure':
                confidenceChange = -0.2;
                insights = 'Fix introduced new error - may need to revert';
                // Allow 3 attempts before rejecting (might be cascading fixes needed)
                if (hypothesis.testCount >= 3) {
                    shouldReject = true;
                    rejectionReason = 'Fix caused new failures';
                }
                break;

            case 'flaky':
                confidenceChange = -0.05;
                insights = 'Inconsistent results - may be timing or race condition';
                break;

            case 'timeout':
                confidenceChange = -0.1;
                insights = 'Action timed out - check for infinite loops or resource issues';
                break;

            default:
                confidenceChange = -0.15;
                insights = 'Unexpected error during action execution';
        }

        const newConfidence = Math.max(0.05, hypothesis.confidence + confidenceChange);

        return {
            newConfidence,
            shouldReject,
            rejectionReason,
            insights,
            suggestedNextSteps: ['Try alternative approach', 'Gather more evidence'],
            evidenceToSeek: ['Check for related errors', 'Review logs more carefully'],
        };
    }

    /**
     * Generate a failure autopsy report
     */
    async generateAutopsy(
        hypothesis: Hypothesis,
        allOutcomes: ActionOutcome[]
    ): Promise<string> {
        const outcomesSummary = allOutcomes.map((o, i) =>
            `Attempt ${i + 1}: ${o.type} (exit: ${o.exitCode})`
        ).join('\n');

        const sections = [
            `# Failure Autopsy Report`,
            ``,
            `## Hypothesis`,
            `- Description: ${hypothesis.description}`,
            `- Category: ${hypothesis.category}`,
            `- Final confidence: ${(hypothesis.confidence * 100).toFixed(1)}%`,
            ``,
            `## Attempts`,
            outcomesSummary,
            ``,
            `## Analysis`,
        ];

        if (hypothesis.rejectionReason) {
            sections.push(`Rejected because: ${hypothesis.rejectionReason}`);
        }

        sections.push(``, `## Evidence`);
        sections.push(`Supporting: ${hypothesis.supportingEvidence.length}`);
        sections.push(`Contradicting: ${hypothesis.contradictingEvidence.length}`);

        sections.push(``, `## Confidence Evolution`);
        for (const point of hypothesis.confidenceHistory.slice(-5)) {
            sections.push(`- ${(point.value * 100).toFixed(1)}%: ${point.reason}`);
        }

        return sections.join('\n');
    }
}

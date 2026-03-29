/**
 * REPAIR.ai - Hypothesis Generator
 * 
 * LLM-powered generation of multiple competing hypotheses.
 * ALWAYS generates 3+ hypotheses - this is non-negotiable.
 */

import { v4 as uuid } from 'uuid';
import {
    Evidence,
    Hypothesis,
    StructuredEvidence,
    FailureCategory,
} from '../types/index.js';
import { LLMClient } from './llm-client.js';

interface GeneratedHypothesis {
    description: string;
    category: string;
    confidence: number;
    rationale: string;
    suggestedFix: string;
    supportingEvidenceIndices: number[];
}

const SYSTEM_PROMPT = `You are REPAIR.ai's hypothesis generator. Your job is to generate multiple competing hypotheses about the root cause of a build/test failure.

CRITICAL RULES:
1. ALWAYS generate at least 3 hypotheses
2. Hypotheses must be distinct and competing (not variations of the same idea)
3. Assign realistic confidence scores (0.1 to 0.95)
4. Higher confidence requires stronger evidence
5. Include at least one "outside the box" hypothesis
6. Reference specific evidence by index

IMPORTANT PATTERNS TO CHECK:
- If error says "No versions available for X", check if X is a TYPO of a real package name (e.g., "lodsh" should be "lodash")
- If npm install fails, check package.json dependencies for typos
- For TypeScript errors, check type annotations and imports

You must respond with a JSON array of hypotheses.`;

export class HypothesisGenerator {
    private llm: LLMClient;
    private minHypotheses: number = 3;
    private maxHypotheses: number = 5;

    constructor(llm: LLMClient) {
        this.llm = llm;
    }

    /**
     * Generate hypotheses from evidence
     */
    async generate(
        evidence: StructuredEvidence,
        rejectedHypotheses: Hypothesis[] = []
    ): Promise<Hypothesis[]> {
        const prompt = this.buildPrompt(evidence, rejectedHypotheses);

        const generated = await this.llm.generateJSON<GeneratedHypothesis[]>(prompt, {
            systemPrompt: SYSTEM_PROMPT,
            temperature: 0.7,
        });

        // Validate we have enough hypotheses
        if (generated.length < this.minHypotheses) {
            // Generate more if needed
            const additional = await this.generateAdditional(
                evidence,
                generated,
                this.minHypotheses - generated.length
            );
            generated.push(...additional);
        }

        // Convert to Hypothesis objects
        return generated.slice(0, this.maxHypotheses).map((g, index) =>
            this.toHypothesis(g, evidence.evidence, index)
        );
    }

    /**
     * Build the prompt for hypothesis generation
     */
    private buildPrompt(
        evidence: StructuredEvidence,
        rejectedHypotheses: Hypothesis[]
    ): string {
        const evidenceList = evidence.evidence
            .map((e, i) => `[${i}] ${e.category}: ${e.content} (confidence: ${e.confidence.toFixed(2)})`)
            .join('\n');

        const rejectedList = rejectedHypotheses.length > 0
            ? `\nPreviously rejected hypotheses (DO NOT repeat these):\n${rejectedHypotheses.map(h => `- ${h.description} (rejected: ${h.rejectionReason})`).join('\n')}`
            : '';

        return `# Failure Analysis

## Summary
${evidence.failureSummary}

## Evidence (reference by index)
${evidenceList}

## Flakiness Assessment
- Deterministic: ${evidence.confidenceBounds.isDeterministic}
- Flakiness probability: ${(evidence.confidenceBounds.flakinessProbability * 100).toFixed(1)}%
${rejectedList}

## Task
Generate ${this.minHypotheses}-${this.maxHypotheses} competing hypotheses about the root cause.

IMPORTANT: The category MUST be one of these exact values:
- dependency_error: npm/yarn package issues, missing or typo'd packages
- package_typo: misspelled package name in package.json
- import_error: missing or incorrect imports/requires  
- type_error: TypeScript/type mismatches
- api_schema_change: breaking API changes
- config_error: configuration file issues (tsconfig, eslint, etc)
- logic_error: runtime logic bugs
- race_condition: async/timing issues
- unknown: can't categorize

Respond with a JSON array:
\`\`\`json
[
  {
    "description": "Clear description of the hypothesis",
    "category": "dependency_error|package_typo|import_error|type_error|api_schema_change|config_error|logic_error|race_condition|unknown",
    "confidence": 0.75,
    "rationale": "Why this hypothesis explains the evidence",
    "suggestedFix": "What fix would resolve this",
    "supportingEvidenceIndices": [0, 2, 3]
  }
]
\`\`\``;
    }

    /**
     * Generate additional hypotheses if needed
     */
    private async generateAdditional(
        evidence: StructuredEvidence,
        existing: GeneratedHypothesis[],
        count: number
    ): Promise<GeneratedHypothesis[]> {
        const existingDescriptions = existing.map(h => h.description).join('\n- ');

        const prompt = `Given this failure evidence:
${evidence.failureSummary}

And these existing hypotheses:
- ${existingDescriptions}

Generate ${count} MORE DISTINCT hypotheses that:
1. Are different from the existing ones
2. Consider alternative root causes
3. Include at least one "unusual" possibility

Respond with a JSON array of hypotheses in the same format.`;

        return this.llm.generateJSON<GeneratedHypothesis[]>(prompt, {
            systemPrompt: SYSTEM_PROMPT,
            temperature: 0.8, // Higher temperature for diversity
        });
    }

    /**
     * Convert generated hypothesis to Hypothesis object
     */
    private toHypothesis(
        generated: GeneratedHypothesis,
        evidence: Evidence[],
        index: number
    ): Hypothesis {
        const supportingEvidence = (generated.supportingEvidenceIndices || [])
            .filter(i => i >= 0 && i < evidence.length)
            .map(i => evidence[i]);

        // Map category string to FailureCategory
        const category = this.mapCategory(generated.category);

        // CLAMP confidence to valid range (0.1 - 0.95)
        // This prevents LLM hallucinating extreme values
        const clampedConfidence = Math.max(0.1, Math.min(0.95, generated.confidence));

        return {
            id: uuid(),
            description: generated.description,
            confidence: clampedConfidence,
            status: 'active',
            category,
            supportingEvidence,
            contradictingEvidence: [],
            rationale: generated.rationale,
            suggestedFix: generated.suggestedFix,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            confidenceHistory: [{
                timestamp: Date.now(),
                value: clampedConfidence,  // Use clamped value here too
                reason: 'Initial generation',
                evidenceIds: supportingEvidence.map(e => e.id),
            }],
            testCount: 0,
        };
    }

    /**
     * Map category string to FailureCategory
     */
    private mapCategory(category: string): FailureCategory {
        const mapping: Record<string, FailureCategory> = {
            // New constrained categories
            'dependency_error': 'dependency_missing',
            'package_typo': 'dependency_conflict',
            'import_error': 'compilation_error',
            'config_error': 'environment_issue',
            'logic_error': 'runtime_error',
            'api_schema_change': 'runtime_error',
            // Original categories
            'dependency_conflict': 'dependency_conflict',
            'dependency_missing': 'dependency_missing',
            'compilation_error': 'compilation_error',
            'type_error': 'type_error',
            'test_assertion': 'test_assertion',
            'test_timeout': 'test_timeout',
            'test_flaky': 'test_flaky',
            'runtime_error': 'runtime_error',
            'environment_issue': 'environment_issue',
            'race_condition': 'race_condition',
            'resource_exhaustion': 'resource_exhaustion',
            'network_error': 'network_error',
            'permission_denied': 'permission_denied',
        };

        return mapping[category.toLowerCase()] || 'unknown';
    }
}

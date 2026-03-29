/**
 * REPAIR.ai - Observation Layer
 * 
 * Main orchestrator for the Observation Layer.
 * Converts raw failure signals into structured, machine-readable evidence.
 * 
 * ⚠️ NO ML IN THIS LAYER - Pure deterministic processing
 */

import { v4 as uuid } from 'uuid';
import {
    FailureSignal,
    StructuredEvidence,
    Evidence,
    FailureCategory
} from '../types/index.js';
import { eventBus } from '../event-bus.js';
import { BuildLogParser } from './parsers/build-log-parser.js';
import { TestFailureParser } from './parsers/test-failure-parser.js';
import { ExitCodeInterpreter } from './parsers/exit-code-interpreter.js';
import { FailureClassifier } from './classifiers/failure-classifier.js';
import { EvidenceTracker } from './evidence-tracker.js';

export class ObservationLayer {
    private buildLogParser: BuildLogParser;
    private testFailureParser: TestFailureParser;
    private exitCodeInterpreter: ExitCodeInterpreter;
    private classifier: FailureClassifier;
    private evidenceTracker: EvidenceTracker;

    constructor() {
        this.buildLogParser = new BuildLogParser();
        this.testFailureParser = new TestFailureParser();
        this.exitCodeInterpreter = new ExitCodeInterpreter();
        this.classifier = new FailureClassifier();
        this.evidenceTracker = new EvidenceTracker();
    }

    /**
     * Process a failure signal and extract structured evidence
     */
    observe(signal: FailureSignal): StructuredEvidence {
        const allEvidence: Evidence[] = [];

        // Parse build logs
        if (signal.buildLog) {
            const buildEvidence = this.buildLogParser.parse(signal.buildLog);
            allEvidence.push(...buildEvidence);
        }

        // Parse test output
        if (signal.testOutput) {
            const testEvidence = this.testFailureParser.parse(signal.testOutput);
            allEvidence.push(...testEvidence);
        }

        // Interpret exit code
        const exitEvidence = this.exitCodeInterpreter.interpret(
            signal.exitCode,
            signal.command
        );
        allEvidence.push(exitEvidence);

        // Track all evidence
        this.evidenceTracker.addAll(allEvidence);

        // Classify the failure
        const classification = this.classifier.classify(allEvidence);
        const distribution = this.classifier.getDistribution(allEvidence);
        const flakiness = this.classifier.isLikelyFlaky(allEvidence);

        // Build structured evidence
        const structured: StructuredEvidence = {
            failureSummary: this.generateSummary(classification, allEvidence),
            failureCategories: distribution.map(d => ({
                category: d.category,
                confidence: d.percentage / 100,
            })),
            evidence: allEvidence,
            classification: {
                primary: classification.category,
                secondary: distribution
                    .filter(d => d.category !== classification.category)
                    .slice(0, 2)
                    .map(d => d.category),
                confidence: classification.confidence,
            },
            confidenceBounds: {
                overall: classification.confidence,
                minConfidence: Math.min(...allEvidence.map(e => e.confidence), classification.confidence),
                maxConfidence: Math.max(...allEvidence.map(e => e.confidence), classification.confidence),
                isDeterministic: !flakiness.isFlaky,
                flakinessProbability: flakiness.probability,
            },
            timestamp: Date.now(),
        };

        // Emit event
        eventBus.emit('evidence:extracted', structured);

        return structured;
    }

    /**
     * Generate human-readable failure summary
     */
    private generateSummary(
        classification: { category: FailureCategory; confidence: number; reasoning: string },
        evidence: Evidence[]
    ): string {
        const parts: string[] = [];

        // Primary classification
        parts.push(`Primary issue: ${this.categoryToHuman(classification.category)}`);
        parts.push(`Confidence: ${(classification.confidence * 100).toFixed(1)}%`);

        // Key evidence
        const topEvidence = evidence
            .sort((a, b) => b.confidence - a.confidence)
            .slice(0, 3);

        if (topEvidence.length > 0) {
            parts.push('Key indicators:');
            for (const e of topEvidence) {
                parts.push(`  - ${e.content.slice(0, 100)}`);
            }
        }

        return parts.join('\n');
    }

    /**
     * Convert category to human-readable text
     */
    private categoryToHuman(category: FailureCategory): string {
        const mapping: Record<FailureCategory, string> = {
            dependency_conflict: 'Dependency version conflict',
            dependency_missing: 'Missing dependency',
            compilation_error: 'Compilation error',
            type_error: 'Type checking error',
            test_assertion: 'Test assertion failure',
            test_timeout: 'Test timeout',
            test_flaky: 'Flaky test',
            runtime_error: 'Runtime error',
            environment_issue: 'Environment configuration issue',
            race_condition: 'Race condition',
            resource_exhaustion: 'Resource exhaustion',
            network_error: 'Network error',
            permission_denied: 'Permission denied',
            unknown: 'Unknown issue',
        };
        return mapping[category] || category;
    }

    /**
     * Get the evidence tracker for provenance queries
     */
    getEvidenceTracker(): EvidenceTracker {
        return this.evidenceTracker;
    }

    /**
     * Get classifier for additional analysis
     */
    getClassifier(): FailureClassifier {
        return this.classifier;
    }

    /**
     * Reset the observation layer state
     */
    reset(): void {
        this.evidenceTracker.clear();
    }
}

// Export individual components for direct use
export { BuildLogParser } from './parsers/build-log-parser.js';
export { TestFailureParser } from './parsers/test-failure-parser.js';
export { ExitCodeInterpreter } from './parsers/exit-code-interpreter.js';
export { FailureClassifier } from './classifiers/failure-classifier.js';
export { EvidenceTracker } from './evidence-tracker.js';

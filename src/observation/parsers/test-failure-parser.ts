/**
 * REPAIR.ai - Test Failure Parser
 * 
 * Deterministic parser for test failures.
 * Extracts stack traces, assertion failures, and flakiness indicators.
 * NO ML - pure pattern matching with provenance.
 */

import { v4 as uuid } from 'uuid';
import { Evidence, FailureCategory } from '../../types/index.js';

interface StackFrame {
    file: string;
    line: number;
    column?: number;
    function?: string;
}

interface TestResult {
    name: string;
    suite?: string;
    status: 'passed' | 'failed' | 'skipped' | 'flaky';
    duration?: number;
    error?: string;
    stackTrace?: StackFrame[];
    assertions?: AssertionFailure[];
}

interface AssertionFailure {
    type: string;
    expected?: string;
    actual?: string;
    message: string;
    line?: number;
}

interface FlakinessIndicator {
    testName: string;
    indicator: 'timing_variance' | 'intermittent_failure' | 'race_condition' | 'order_dependent';
    confidence: number;
    evidence: string;
}

// Patterns for different test frameworks
const JEST_PATTERNS = {
    testFailed: /✕\s+(.+)\s+\((\d+)\s*ms\)/,
    testPassed: /✓\s+(.+)\s+\((\d+)\s*ms\)/,
    suiteName: /^\s*(FAIL|PASS)\s+(.+)/,
    assertion: /expect\(received\)\.(.+)/,
    expected: /Expected:\s*(.+)/,
    received: /Received:\s*(.+)/,
};

const VITEST_PATTERNS = {
    testFailed: /×\s+(.+)\s+(\d+)ms/,
    testPassed: /✓\s+(.+)\s+(\d+)ms/,
    assertion: /AssertionError:\s*(.+)/,
};

const MOCHA_PATTERNS = {
    testFailed: /\d+\)\s+(.+):/,
    testPassed: /✓\s+(.+)/,
    assertion: /AssertionError:\s*(.+)/,
};

// Stack trace patterns
const STACK_PATTERNS = {
    nodeStack: /at\s+(?:(.+?)\s+\()?(.+):(\d+):(\d+)\)?/,
    pythonStack: /File "(.+)", line (\d+), in (.+)/,
    javaStack: /at\s+(.+)\((.+):(\d+)\)/,
};

// Flakiness indicators
const FLAKINESS_PATTERNS = [
    { regex: /timeout/i, indicator: 'timing_variance' as const, confidence: 0.7 },
    { regex: /timed out/i, indicator: 'timing_variance' as const, confidence: 0.8 },
    { regex: /race condition/i, indicator: 'race_condition' as const, confidence: 0.9 },
    { regex: /ECONNRESET|ECONNREFUSED/i, indicator: 'intermittent_failure' as const, confidence: 0.75 },
    { regex: /random|flaky|intermittent/i, indicator: 'intermittent_failure' as const, confidence: 0.85 },
];

export class TestFailureParser {
    private sourceFile: string;

    constructor(sourceFile: string = 'test-output.log') {
        this.sourceFile = sourceFile;
    }

    /**
     * Parse test output into structured evidence
     */
    parse(output: string): Evidence[] {
        const results = this.parseTestResults(output);
        const evidence: Evidence[] = [];

        for (const result of results) {
            if (result.status === 'failed' || result.status === 'flaky') {
                evidence.push(...this.testResultToEvidence(result, output));
            }
        }

        // Add flakiness evidence
        const flakinessIndicators = this.detectFlakiness(output, results);
        for (const indicator of flakinessIndicators) {
            evidence.push(this.flakinessToEvidence(indicator));
        }

        return evidence;
    }

    /**
     * Parse test results from output
     */
    private parseTestResults(output: string): TestResult[] {
        const results: TestResult[] = [];
        const lines = output.split('\n');

        let currentSuite: string | undefined;
        let i = 0;

        while (i < lines.length) {
            const line = lines[i];

            // Check for suite name
            const suiteMatch = line.match(JEST_PATTERNS.suiteName);
            if (suiteMatch) {
                currentSuite = suiteMatch[2];
            }

            // Check for failed test
            const failedMatch = line.match(JEST_PATTERNS.testFailed) ||
                line.match(VITEST_PATTERNS.testFailed) ||
                line.match(MOCHA_PATTERNS.testFailed);

            if (failedMatch) {
                const result = this.parseFailedTest(lines, i, failedMatch, currentSuite);
                results.push(result);
            }

            // Check for passed test
            const passedMatch = line.match(JEST_PATTERNS.testPassed) ||
                line.match(VITEST_PATTERNS.testPassed) ||
                line.match(MOCHA_PATTERNS.testPassed);

            if (passedMatch) {
                results.push({
                    name: passedMatch[1],
                    suite: currentSuite,
                    status: 'passed',
                    duration: passedMatch[2] ? parseInt(passedMatch[2], 10) : undefined,
                });
            }

            i++;
        }

        return results;
    }

    /**
     * Parse a failed test with error details and stack trace
     */
    private parseFailedTest(
        lines: string[],
        startIndex: number,
        match: RegExpMatchArray,
        suite?: string
    ): TestResult {
        const result: TestResult = {
            name: match[1],
            suite,
            status: 'failed',
            duration: match[2] ? parseInt(match[2], 10) : undefined,
            stackTrace: [],
            assertions: [],
        };

        // Look ahead for error details and stack trace
        let i = startIndex + 1;
        const errorLines: string[] = [];

        while (i < lines.length && i < startIndex + 50) {
            const line = lines[i];

            // Parse stack frames
            const stackMatch = line.match(STACK_PATTERNS.nodeStack);
            if (stackMatch) {
                result.stackTrace!.push({
                    function: stackMatch[1],
                    file: stackMatch[2],
                    line: parseInt(stackMatch[3], 10),
                    column: stackMatch[4] ? parseInt(stackMatch[4], 10) : undefined,
                });
            }

            // Parse assertion failures
            const assertMatch = line.match(JEST_PATTERNS.assertion) ||
                line.match(VITEST_PATTERNS.assertion);
            if (assertMatch) {
                const assertion: AssertionFailure = {
                    type: assertMatch[1],
                    message: line,
                };

                // Look for expected/received
                if (i + 1 < lines.length) {
                    const expectedMatch = lines[i + 1].match(JEST_PATTERNS.expected);
                    if (expectedMatch) assertion.expected = expectedMatch[1];
                }
                if (i + 2 < lines.length) {
                    const receivedMatch = lines[i + 2].match(JEST_PATTERNS.received);
                    if (receivedMatch) assertion.actual = receivedMatch[1];
                }

                result.assertions!.push(assertion);
            }

            // Stop at next test or end markers
            if (line.match(/^\s*(✓|✕|×|\d+\))/) && i > startIndex + 1) break;
            if (line.match(/Test Suites:|Tests:/)) break;

            if (!line.match(/^\s*$/)) {
                errorLines.push(line);
            }
            i++;
        }

        result.error = errorLines.join('\n');
        return result;
    }

    /**
     * Detect flakiness indicators
     */
    private detectFlakiness(output: string, results: TestResult[]): FlakinessIndicator[] {
        const indicators: FlakinessIndicator[] = [];

        // Check output for flakiness patterns
        for (const pattern of FLAKINESS_PATTERNS) {
            const match = output.match(pattern.regex);
            if (match) {
                indicators.push({
                    testName: 'unknown',
                    indicator: pattern.indicator,
                    confidence: pattern.confidence,
                    evidence: match[0],
                });
            }
        }

        // Check for high timing variance (potential flakiness)
        const durations = results
            .filter(r => r.duration !== undefined)
            .map(r => r.duration!);

        if (durations.length > 2) {
            const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
            const variance = durations.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / durations.length;
            const cv = Math.sqrt(variance) / mean; // Coefficient of variation

            if (cv > 0.5) { // High timing variance
                indicators.push({
                    testName: 'multiple tests',
                    indicator: 'timing_variance',
                    confidence: Math.min(0.9, cv),
                    evidence: `Coefficient of variation: ${cv.toFixed(2)}`,
                });
            }
        }

        return indicators;
    }

    /**
     * Convert test result to evidence
     */
    private testResultToEvidence(result: TestResult, rawOutput: string): Evidence[] {
        const evidence: Evidence[] = [];
        const lines = rawOutput.split('\n');

        // Find line number of the test failure
        const testLine = lines.findIndex(l => l.includes(result.name)) + 1;

        // Main failure evidence
        evidence.push({
            id: uuid(),
            source: {
                type: 'stacktrace',
                file: this.sourceFile,
                line: testLine,
                timestamp: Date.now(),
            },
            content: `Test "${result.name}" failed: ${result.error?.slice(0, 200) || 'Unknown error'}`,
            category: this.categorizeTestFailure(result),
            confidence: 0.9,
            extractedAt: Date.now(),
        });

        // Add evidence for each assertion failure
        for (const assertion of result.assertions || []) {
            evidence.push({
                id: uuid(),
                source: {
                    type: 'stacktrace',
                    file: this.sourceFile,
                    line: assertion.line || testLine,
                    timestamp: Date.now(),
                },
                content: `Assertion failed: expected ${assertion.expected}, got ${assertion.actual}`,
                category: 'test_assertion',
                confidence: 0.95,
                extractedAt: Date.now(),
            });
        }

        return evidence;
    }

    /**
     * Convert flakiness indicator to evidence
     */
    private flakinessToEvidence(indicator: FlakinessIndicator): Evidence {
        return {
            id: uuid(),
            source: {
                type: 'timing',
                file: this.sourceFile,
                timestamp: Date.now(),
            },
            content: `Flakiness detected (${indicator.indicator}): ${indicator.evidence}`,
            category: indicator.indicator === 'race_condition' ? 'race_condition' : 'test_flaky',
            confidence: indicator.confidence,
            extractedAt: Date.now(),
        };
    }

    /**
     * Categorize test failure type
     */
    private categorizeTestFailure(result: TestResult): FailureCategory {
        const error = result.error?.toLowerCase() || '';

        if (error.includes('timeout') || error.includes('timed out')) {
            return 'test_timeout';
        }
        if (error.includes('expect') || error.includes('assert')) {
            return 'test_assertion';
        }
        if (error.includes('race') || error.includes('concurrent')) {
            return 'race_condition';
        }
        if (result.status === 'flaky') {
            return 'test_flaky';
        }
        return 'test_assertion';
    }
}

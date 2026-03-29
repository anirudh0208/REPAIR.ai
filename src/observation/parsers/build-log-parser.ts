/**
 * REPAIR.ai - Build Log Parser
 * 
 * Deterministic parser for build logs (stdout/stderr).
 * NO ML - pure regex and pattern matching.
 * Every extraction includes line-level provenance.
 */

import { v4 as uuid } from 'uuid';
import { Evidence, EvidenceSource, FailureCategory } from '../../types/index.js';

interface ParsedLine {
    lineNumber: number;
    content: string;
    type: 'error' | 'warning' | 'info' | 'normal';
}

interface ExtractedPattern {
    pattern: string;
    category: FailureCategory;
    confidence: number;
    lineNumber: number;
    content: string;
    details: Record<string, string>;
}

// Error patterns with categories and confidence scores
const ERROR_PATTERNS: {
    regex: RegExp;
    category: FailureCategory;
    confidence: number;
    extractDetails?: (match: RegExpMatchArray) => Record<string, string>;
}[] = [
        // NPM/Node dependency errors
        {
            regex: /npm ERR! peer dep missing: ([^,]+), required by (.+)/i,
            category: 'dependency_missing',
            confidence: 0.95,
            extractDetails: (m) => ({ missing: m[1], requiredBy: m[2] }),
        },
        {
            regex: /npm ERR! ERESOLVE (unable to resolve dependency tree|could not resolve)/i,
            category: 'dependency_conflict',
            confidence: 0.95,
            extractDetails: () => ({}),
        },
        {
            regex: /npm ERR! peer (.+) from (.+)/i,
            category: 'dependency_conflict',
            confidence: 0.9,
            extractDetails: (m) => ({ peer: m[1], from: m[2] }),
        },
        {
            regex: /Cannot find module '([^']+)'/i,
            category: 'dependency_missing',
            confidence: 0.9,
            extractDetails: (m) => ({ module: m[1] }),
        },
        {
            regex: /Module not found: Error: Can't resolve '([^']+)'/i,
            category: 'dependency_missing',
            confidence: 0.9,
            extractDetails: (m) => ({ module: m[1] }),
        },

        // TypeScript errors
        {
            regex: /error TS(\d+): (.+)/i,
            category: 'type_error',
            confidence: 0.95,
            extractDetails: (m) => ({ code: `TS${m[1]}`, message: m[2] }),
        },
        {
            regex: /Type '([^']+)' is not assignable to type '([^']+)'/i,
            category: 'type_error',
            confidence: 0.9,
            extractDetails: (m) => ({ actual: m[1], expected: m[2] }),
        },
        {
            regex: /Property '([^']+)' does not exist on type '([^']+)'/i,
            category: 'type_error',
            confidence: 0.9,
            extractDetails: (m) => ({ property: m[1], type: m[2] }),
        },

        // Compilation errors
        {
            regex: /SyntaxError: (.+)/i,
            category: 'compilation_error',
            confidence: 0.95,
            extractDetails: (m) => ({ message: m[1] }),
        },
        {
            regex: /error: (.+) at line (\d+)/i,
            category: 'compilation_error',
            confidence: 0.85,
            extractDetails: (m) => ({ message: m[1], line: m[2] }),
        },

        // Runtime errors
        {
            regex: /ReferenceError: ([^ ]+) is not defined/i,
            category: 'runtime_error',
            confidence: 0.9,
            extractDetails: (m) => ({ identifier: m[1] }),
        },
        {
            regex: /TypeError: Cannot read propert(y|ies) (.+) of (undefined|null)/i,
            category: 'runtime_error',
            confidence: 0.9,
            extractDetails: (m) => ({ property: m[2], of: m[3] }),
        },

        // Environment issues
        {
            regex: /ENOENT: no such file or directory, (?:open|stat) '([^']+)'/i,
            category: 'environment_issue',
            confidence: 0.85,
            extractDetails: (m) => ({ path: m[1] }),
        },
        {
            regex: /EACCES: permission denied/i,
            category: 'permission_denied',
            confidence: 0.95,
            extractDetails: () => ({}),
        },
        {
            regex: /ECONNREFUSED|ETIMEDOUT|ENETUNREACH/i,
            category: 'network_error',
            confidence: 0.9,
            extractDetails: () => ({}),
        },

        // Resource issues
        {
            regex: /FATAL ERROR: (.+) - JavaScript heap out of memory/i,
            category: 'resource_exhaustion',
            confidence: 0.95,
            extractDetails: (m) => ({ location: m[1] }),
        },
        {
            regex: /Error: ENOMEM/i,
            category: 'resource_exhaustion',
            confidence: 0.95,
            extractDetails: () => ({}),
        },
    ];

// Warning patterns
const WARNING_PATTERNS: RegExp[] = [
    /warning:/i,
    /WARN/,
    /deprecated/i,
    /⚠/,
];

export class BuildLogParser {
    private sourceFile: string;

    constructor(sourceFile: string = 'build.log') {
        this.sourceFile = sourceFile;
    }

    /**
     * Parse raw build log into structured evidence
     */
    parse(log: string): Evidence[] {
        const lines = this.parseLines(log);
        const patterns = this.extractPatterns(lines);
        return this.convertToEvidence(patterns);
    }

    /**
     * Parse log into typed lines
     */
    private parseLines(log: string): ParsedLine[] {
        return log.split('\n').map((content, index) => ({
            lineNumber: index + 1,
            content,
            type: this.classifyLine(content),
        }));
    }

    /**
     * Classify a line as error, warning, info, or normal
     */
    private classifyLine(content: string): ParsedLine['type'] {
        const lower = content.toLowerCase();

        if (lower.includes('error') || lower.includes('err!') || lower.includes('failed')) {
            return 'error';
        }
        if (WARNING_PATTERNS.some(p => p.test(content))) {
            return 'warning';
        }
        if (lower.includes('info') || lower.includes('notice')) {
            return 'info';
        }
        return 'normal';
    }

    /**
     * Extract patterns from parsed lines
     */
    private extractPatterns(lines: ParsedLine[]): ExtractedPattern[] {
        const patterns: ExtractedPattern[] = [];

        for (const line of lines) {
            for (const pattern of ERROR_PATTERNS) {
                const match = line.content.match(pattern.regex);
                if (match) {
                    patterns.push({
                        pattern: pattern.regex.source,
                        category: pattern.category,
                        confidence: pattern.confidence,
                        lineNumber: line.lineNumber,
                        content: line.content.trim(),
                        details: pattern.extractDetails?.(match) || {},
                    });
                    break; // Only match first pattern per line
                }
            }
        }

        return patterns;
    }

    /**
     * Convert extracted patterns to Evidence objects with provenance
     */
    private convertToEvidence(patterns: ExtractedPattern[]): Evidence[] {
        return patterns.map(p => ({
            id: uuid(),
            source: {
                type: 'log' as const,
                file: this.sourceFile,
                line: p.lineNumber,
                timestamp: Date.now(),
            },
            content: p.content,
            category: p.category,
            confidence: p.confidence,
            extractedAt: Date.now(),
        }));
    }

    /**
     * Get error summary from parsed log
     */
    getSummary(log: string): {
        totalLines: number;
        errorCount: number;
        warningCount: number;
        categories: Map<FailureCategory, number>;
    } {
        const lines = this.parseLines(log);
        const patterns = this.extractPatterns(lines);

        const categories = new Map<FailureCategory, number>();
        for (const p of patterns) {
            categories.set(p.category, (categories.get(p.category) || 0) + 1);
        }

        return {
            totalLines: lines.length,
            errorCount: lines.filter(l => l.type === 'error').length,
            warningCount: lines.filter(l => l.type === 'warning').length,
            categories,
        };
    }
}

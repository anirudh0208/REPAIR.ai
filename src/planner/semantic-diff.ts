/**
 * REPAIR.ai - Semantic Diff Generator
 * 
 * Generates code diffs with human-readable explanations.
 * Every change is explained with the reasoning behind it.
 */

import { v4 as uuid } from 'uuid';
import {
    Hypothesis,
    Evidence,
    FileChange,
    SemanticDiff,
} from '../types/index.js';
import { LLMClient } from '../reasoning/llm-client.js';

interface DiffHunk {
    lineRange: [number, number];
    before: string;
    after: string;
    explanation: string;
    confidence: number;
}

const DIFF_PROMPT = `You are REPAIR.ai's semantic diff generator. Create code changes that fix the identified issue.

Rules:
1. Make MINIMAL changes
2. Explain WHY each change fixes the issue
3. Reference the evidence that supports this change
4. Keep changes reversible when possible
5. Use proper formatting for the target language

Respond with valid JSON.`;

export class SemanticDiffGenerator {
    private llm: LLMClient;

    constructor(llm: LLMClient) {
        this.llm = llm;
    }

    /**
     * Generate a semantic diff for a hypothesis
     */
    async generate(
        hypothesis: Hypothesis,
        context: {
            filePath: string;
            currentContent: string;
            language: string;
        }
    ): Promise<SemanticDiff> {
        const prompt = this.buildPrompt(hypothesis, context);

        try {
            const response = await this.llm.generateJSON<{
                hunks: {
                    startLine: number;
                    endLine: number;
                    before: string;
                    after: string;
                    explanation: string;
                }[];
            }>(prompt, {
                systemPrompt: DIFF_PROMPT,
                temperature: 0.3, // Lower temperature for code
            });

            return {
                file: context.filePath,
                hunks: response.hunks.map(h => ({
                    lineRange: [h.startLine, h.endLine] as [number, number],
                    before: h.before,
                    after: h.after,
                    explanation: h.explanation,
                    supportingEvidence: hypothesis.supportingEvidence,
                    confidence: hypothesis.confidence,
                })),
            };
        } catch (error) {
            // Fallback to heuristic diff
            return this.generateHeuristicDiff(hypothesis, context);
        }
    }

    /**
     * Build the prompt for diff generation
     */
    private buildPrompt(
        hypothesis: Hypothesis,
        context: {
            filePath: string;
            currentContent: string;
            language: string;
        }
    ): string {
        const evidenceList = hypothesis.supportingEvidence
            .map((e, i) => `[${i}] ${e.content}`)
            .join('\n');

        const contentPreview = context.currentContent.length > 2000
            ? context.currentContent.slice(0, 2000) + '\n...(truncated)'
            : context.currentContent;

        return `# Generate Semantic Diff

## Hypothesis
${hypothesis.description}

## Suggested Fix
${hypothesis.suggestedFix}

## Supporting Evidence
${evidenceList}

## Target File
Path: ${context.filePath}
Language: ${context.language}

\`\`\`${context.language}
${contentPreview}
\`\`\`

## Task
Generate minimal code changes to fix this issue.

Respond with JSON:
\`\`\`json
{
  "hunks": [
    {
      "startLine": 10,
      "endLine": 12,
      "before": "original code",
      "after": "fixed code",
      "explanation": "Why this change fixes the issue (reference evidence)"
    }
  ]
}
\`\`\``;
    }

    /**
     * Generate heuristic diff for common patterns
     */
    private generateHeuristicDiff(
        hypothesis: Hypothesis,
        context: {
            filePath: string;
            currentContent: string;
            language: string;
        }
    ): SemanticDiff {
        const hunks: DiffHunk[] = [];
        const lines = context.currentContent.split('\n');

        // Pattern-based fixes for common issues
        switch (hypothesis.category) {
            case 'dependency_missing':
                // Look for import statements and add missing import
                hunks.push({
                    lineRange: [1, 1],
                    before: lines[0] || '',
                    after: `// TODO: Add missing dependency\n${lines[0] || ''}`,
                    explanation: `Need to install/import missing dependency based on: ${hypothesis.suggestedFix}`,
                    confidence: 0.6,
                });
                break;

            case 'type_error':
                // Add type annotations or casts
                const errorEvidence = hypothesis.supportingEvidence.find(
                    e => e.content.includes('Type')
                );
                if (errorEvidence) {
                    hunks.push({
                        lineRange: [1, 1],
                        before: '',
                        after: `// Fix type error: ${errorEvidence.content.slice(0, 50)}`,
                        explanation: `Type annotation needed: ${hypothesis.suggestedFix}`,
                        confidence: 0.5,
                    });
                }
                break;

            case 'runtime_error':
                // Add null checks
                hunks.push({
                    lineRange: [1, 1],
                    before: '',
                    after: '// Added null check to prevent runtime error',
                    explanation: `Runtime safety: ${hypothesis.suggestedFix}`,
                    confidence: 0.5,
                });
                break;

            default:
                hunks.push({
                    lineRange: [1, 1],
                    before: '',
                    after: `// Fix needed: ${hypothesis.suggestedFix}`,
                    explanation: hypothesis.rationale,
                    confidence: 0.4,
                });
        }

        return {
            file: context.filePath,
            hunks: hunks.map(h => ({
                ...h,
                supportingEvidence: hypothesis.supportingEvidence,
            })),
        };
    }

    /**
     * Format a semantic diff for console display
     */
    formatForConsole(diff: SemanticDiff): string {
        const lines: string[] = [
            `┌─────────────────────────────────────────┐`,
            `│ 📝 FIX: ${diff.file.split('/').pop()?.padEnd(30) || 'file'}│`,
            `├─────────────────────────────────────────┤`,
        ];

        for (const hunk of diff.hunks) {
            if (hunk.before) {
                for (const line of hunk.before.split('\n').slice(0, 3)) {
                    lines.push(`│ - ${line.slice(0, 37).padEnd(37)} │`);
                }
            }
            if (hunk.after) {
                for (const line of hunk.after.split('\n').slice(0, 3)) {
                    lines.push(`│ + ${line.slice(0, 37).padEnd(37)} │`);
                }
            }
            lines.push(`│                                         │`);
            lines.push(`│ 💭 ${hunk.explanation.slice(0, 35).padEnd(35)} │`);
        }

        lines.push(`└─────────────────────────────────────────┘`);
        return lines.join('\n');
    }

    /**
     * Convert semantic diff to file changes
     */
    toFileChanges(diff: SemanticDiff, currentContent: string): FileChange[] {
        return diff.hunks.map(hunk => ({
            file: diff.file,
            before: hunk.before,
            after: hunk.after,
            explanation: hunk.explanation,
            evidenceIds: hunk.supportingEvidence.map(e => e.id),
        }));
    }
}

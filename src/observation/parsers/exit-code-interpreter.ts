/**
 * REPAIR.ai - Exit Code Interpreter
 * 
 * Semantic mapping of exit codes to failure categories.
 * Completely deterministic.
 */

import { v4 as uuid } from 'uuid';
import { Evidence, FailureCategory } from '../../types/index.js';

interface ExitCodeMapping {
    category: FailureCategory;
    description: string;
    confidence: number;
}

// Standard Unix/POSIX exit codes
const STANDARD_EXIT_CODES: Record<number, ExitCodeMapping> = {
    0: { category: 'unknown', description: 'Success', confidence: 1.0 },
    1: { category: 'runtime_error', description: 'General error', confidence: 0.5 },
    2: { category: 'runtime_error', description: 'Misuse of shell command', confidence: 0.7 },
    126: { category: 'permission_denied', description: 'Command not executable', confidence: 0.9 },
    127: { category: 'environment_issue', description: 'Command not found', confidence: 0.95 },
    128: { category: 'runtime_error', description: 'Invalid exit argument', confidence: 0.8 },
    130: { category: 'runtime_error', description: 'Script terminated by Ctrl+C', confidence: 0.95 },
    137: { category: 'resource_exhaustion', description: 'Process killed (SIGKILL, likely OOM)', confidence: 0.85 },
    139: { category: 'runtime_error', description: 'Segmentation fault (SIGSEGV)', confidence: 0.95 },
    143: { category: 'runtime_error', description: 'Process terminated (SIGTERM)', confidence: 0.9 },
};

// NPM-specific exit codes
const NPM_EXIT_CODES: Record<number, ExitCodeMapping> = {
    1: { category: 'runtime_error', description: 'NPM generic error', confidence: 0.5 },
    2: { category: 'dependency_conflict', description: 'NPM lifecycle script failed', confidence: 0.6 },
};

// TypeScript compiler exit codes
const TSC_EXIT_CODES: Record<number, ExitCodeMapping> = {
    1: { category: 'type_error', description: 'TypeScript compilation errors', confidence: 0.9 },
    2: { category: 'compilation_error', description: 'TypeScript config error', confidence: 0.85 },
};

// Jest/Vitest exit codes
const TEST_RUNNER_EXIT_CODES: Record<number, ExitCodeMapping> = {
    1: { category: 'test_assertion', description: 'Tests failed', confidence: 0.9 },
};

export class ExitCodeInterpreter {
    /**
     * Interpret an exit code and produce evidence
     */
    interpret(
        exitCode: number,
        command?: string,
        sourceFile: string = 'command'
    ): Evidence {
        const mapping = this.getMapping(exitCode, command);

        return {
            id: uuid(),
            source: {
                type: 'exitcode',
                file: sourceFile,
                timestamp: Date.now(),
            },
            content: `Exit code ${exitCode}: ${mapping.description}`,
            category: mapping.category,
            confidence: mapping.confidence,
            extractedAt: Date.now(),
        };
    }

    /**
     * Get mapping for an exit code
     */
    private getMapping(exitCode: number, command?: string): ExitCodeMapping {
        // Check command-specific codes first
        if (command) {
            const cmd = command.toLowerCase();

            if (cmd.includes('npm') || cmd.includes('yarn') || cmd.includes('pnpm')) {
                if (NPM_EXIT_CODES[exitCode]) return NPM_EXIT_CODES[exitCode];
            }

            if (cmd.includes('tsc') || cmd.includes('typescript')) {
                if (TSC_EXIT_CODES[exitCode]) return TSC_EXIT_CODES[exitCode];
            }

            if (cmd.includes('jest') || cmd.includes('vitest') || cmd.includes('mocha') || cmd.includes('test')) {
                if (TEST_RUNNER_EXIT_CODES[exitCode]) return TEST_RUNNER_EXIT_CODES[exitCode];
            }
        }

        // Fall back to standard codes
        if (STANDARD_EXIT_CODES[exitCode]) {
            return STANDARD_EXIT_CODES[exitCode];
        }

        // Handle signal-based exit codes (128 + signal number)
        if (exitCode > 128 && exitCode < 192) {
            const signal = exitCode - 128;
            return {
                category: 'runtime_error',
                description: `Process killed by signal ${signal}`,
                confidence: 0.7,
            };
        }

        // Unknown exit code
        return {
            category: 'unknown',
            description: `Unknown exit code: ${exitCode}`,
            confidence: 0.3,
        };
    }

    /**
     * Check if an exit code indicates success
     */
    isSuccess(exitCode: number): boolean {
        return exitCode === 0;
    }

    /**
     * Check if an exit code indicates a potentially flaky failure
     */
    isPotentiallyFlaky(exitCode: number): boolean {
        // Signals and timeouts can be flaky
        return exitCode === 137 || // OOM killer
            exitCode === 124 || // timeout command
            exitCode === 143;   // SIGTERM
    }
}

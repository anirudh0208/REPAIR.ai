/**
 * REPAIR.ai - Configuration Loader
 * 
 * Loads configuration from environment variables with validation.
 */

import 'dotenv/config';
import { LLMProvider, SafetyConfig } from './types/index.js';

export interface Config {
    llm: {
        primary: LLMProvider;
        geminiApiKey: string;
        groqApiKey: string;
    };
    safety: SafetyConfig;
    ui: {
        port: number;
        wsPort: number;
    };
}

function getEnv(key: string, defaultValue?: string): string {
    const value = process.env[key];
    if (!value && defaultValue === undefined) {
        throw new Error(`Missing required environment variable: ${key}`);
    }
    return value || defaultValue!;
}

function getEnvNumber(key: string, defaultValue: number): number {
    const value = process.env[key];
    return value ? parseInt(value, 10) : defaultValue;
}

function getEnvBoolean(key: string, defaultValue: boolean): boolean {
    const value = process.env[key];
    if (!value) return defaultValue;
    return value.toLowerCase() === 'true';
}

export function loadConfig(): Config {
    return {
        llm: {
            primary: (getEnv('PRIMARY_LLM', 'gemini') as LLMProvider),
            geminiApiKey: getEnv('GEMINI_API_KEY', ''),
            groqApiKey: getEnv('GROQ_API_KEY', ''),
        },
        safety: {
            maxAttempts: getEnvNumber('MAX_REPAIR_ATTEMPTS', 10),
            maxHypotheses: getEnvNumber('MAX_HYPOTHESIS_COUNT', 5),
            sandboxTimeoutMs: getEnvNumber('SANDBOX_TIMEOUT_MS', 60000),
            enableDestructiveActions: getEnvBoolean('ENABLE_DESTRUCTIVE_ACTIONS', false),
            whitelistedPaths: [],
            whitelistedCommands: ['npm', 'node', 'npx', 'tsc', 'vitest', 'jest'],
            humanApprovalRequired: false,
        },
        ui: {
            port: getEnvNumber('UI_PORT', 3000),
            wsPort: getEnvNumber('WEBSOCKET_PORT', 3001),
        },
    };
}

// Default safety configuration - NEVER allow destructive actions
export const DEFAULT_SAFETY_CONFIG: SafetyConfig = {
    maxAttempts: 10,
    maxHypotheses: 5,
    sandboxTimeoutMs: 60000,
    enableDestructiveActions: false,
    whitelistedPaths: [],
    whitelistedCommands: ['npm', 'node', 'npx', 'tsc', 'vitest', 'jest', 'pnpm', 'yarn'],
    humanApprovalRequired: false,
};

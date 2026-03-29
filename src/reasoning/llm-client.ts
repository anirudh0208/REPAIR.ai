/**
 * REPAIR.ai - LLM Client
 * 
 * Unified LLM interface supporting Gemini and Groq.
 * Includes automatic fallback between providers.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { jsonrepair } from 'jsonrepair';
import { LLMConfig, LLMProvider, LLMResponse } from '../types/index.js';

export interface LLMMessage {
    role: 'user' | 'assistant' | 'system';
    content: string;
}

// Ollama configuration
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'mistral';

export class LLMClient {
    private gemini?: GoogleGenerativeAI;
    private groq?: Groq;
    private ollamaAvailable: boolean = false;
    private primaryProvider: LLMProvider;
    private fallbackProviders: LLMProvider[] = [];

    constructor(
        geminiApiKey?: string,
        groqApiKey?: string,
        primary: LLMProvider = 'ollama'
    ) {
        if (geminiApiKey) {
            this.gemini = new GoogleGenerativeAI(geminiApiKey);
        }
        if (groqApiKey) {
            this.groq = new Groq({ apiKey: groqApiKey });
        }

        this.primaryProvider = primary;

        // Build fallback chain: ollama -> groq -> gemini (or adjust based on primary)
        if (primary === 'ollama') {
            if (this.groq) this.fallbackProviders.push('groq');
            if (this.gemini) this.fallbackProviders.push('gemini');
        } else if (primary === 'groq') {
            this.fallbackProviders.push('ollama');
            if (this.gemini) this.fallbackProviders.push('gemini');
        } else {
            this.fallbackProviders.push('ollama');
            if (this.groq) this.fallbackProviders.push('groq');
        }

        // Check ollama availability (async, will be set after first call attempt)
        this.checkOllamaAvailability();
    }

    /**
     * Check if Ollama is available
     */
    private async checkOllamaAvailability(): Promise<void> {
        try {
            const response = await fetch(`${OLLAMA_URL}/api/tags`);
            if (response.ok) {
                const data = await response.json();
                this.ollamaAvailable = data.models && data.models.length > 0;
                if (this.ollamaAvailable) {
                    console.log(`✓ Ollama available with ${data.models.length} model(s)`);
                }
            }
        } catch {
            this.ollamaAvailable = false;
        }
    }

    /**
     * Generate a completion
     */
    async complete(
        prompt: string,
        options: {
            temperature?: number;
            maxTokens?: number;
            systemPrompt?: string;
        } = {}
    ): Promise<LLMResponse> {
        const startTime = Date.now();

        try {
            // Try primary provider
            return await this.completeWithProvider(
                this.primaryProvider,
                prompt,
                options,
                startTime
            );
        } catch (error) {
            console.warn(`Primary provider (${this.primaryProvider}) failed:`, error);

            // Try fallback providers in order
            for (const fallbackProvider of this.fallbackProviders) {
                try {
                    console.log(`Falling back to ${fallbackProvider}...`);
                    return await this.completeWithProvider(
                        fallbackProvider,
                        prompt,
                        options,
                        startTime
                    );
                } catch (fallbackError) {
                    console.warn(`Fallback provider (${fallbackProvider}) failed:`, fallbackError);
                }
            }

            throw error;
        }
    }

    /**
     * Generate with a specific provider
     */
    private async completeWithProvider(
        provider: LLMProvider,
        prompt: string,
        options: {
            temperature?: number;
            maxTokens?: number;
            systemPrompt?: string;
        },
        startTime: number
    ): Promise<LLMResponse> {
        if (provider === 'gemini') {
            return this.completeWithGemini(prompt, options, startTime);
        } else if (provider === 'groq') {
            return this.completeWithGroq(prompt, options, startTime);
        } else {
            return this.completeWithOllama(prompt, options, startTime);
        }
    }

    /**
     * Complete with Gemini
     */
    private async completeWithGemini(
        prompt: string,
        options: {
            temperature?: number;
            maxTokens?: number;
            systemPrompt?: string;
        },
        startTime: number
    ): Promise<LLMResponse> {
        if (!this.gemini) {
            throw new Error('Gemini not configured');
        }

        const model = this.gemini.getGenerativeModel({
            model: 'gemini-2.5-flash-lite',
            generationConfig: {
                temperature: options.temperature ?? 0.7,
                maxOutputTokens: options.maxTokens ?? 4096,
            },
        });

        const fullPrompt = options.systemPrompt
            ? `${options.systemPrompt}\n\n${prompt}`
            : prompt;

        const result = await model.generateContent(fullPrompt);
        const response = result.response;
        const text = response.text();

        return {
            content: text,
            tokensUsed: text.length / 4, // Approximate
            provider: 'gemini',
            latencyMs: Date.now() - startTime,
        };
    }

    /**
     * Complete with Groq
     */
    private async completeWithGroq(
        prompt: string,
        options: {
            temperature?: number;
            maxTokens?: number;
            systemPrompt?: string;
        },
        startTime: number
    ): Promise<LLMResponse> {
        if (!this.groq) {
            throw new Error('Groq not configured');
        }

        const messages: { role: 'user' | 'assistant' | 'system'; content: string }[] = [];

        if (options.systemPrompt) {
            messages.push({ role: 'system', content: options.systemPrompt });
        }
        messages.push({ role: 'user', content: prompt });

        const completion = await this.groq.chat.completions.create({
            messages,
            model: 'llama-3.1-8b-instant',
            temperature: options.temperature ?? 0.7,
            max_tokens: options.maxTokens ?? 4096,
        });

        const content = completion.choices[0]?.message?.content || '';

        return {
            content,
            tokensUsed: completion.usage?.total_tokens || content.length / 4,
            provider: 'groq',
            latencyMs: Date.now() - startTime,
        };
    }

    /**
     * Complete with Ollama (local LLM)
     */
    private async completeWithOllama(
        prompt: string,
        options: {
            temperature?: number;
            maxTokens?: number;
            systemPrompt?: string;
        },
        startTime: number
    ): Promise<LLMResponse> {
        const messages: { role: string; content: string }[] = [];

        if (options.systemPrompt) {
            messages.push({ role: 'system', content: options.systemPrompt });
        }
        messages.push({ role: 'user', content: prompt });

        const response = await fetch(`${OLLAMA_URL}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: OLLAMA_MODEL,
                messages,
                stream: false,
                options: {
                    temperature: options.temperature ?? 0.7,
                    num_predict: options.maxTokens ?? 4096,
                },
            }),
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Ollama error: ${response.status} - ${errorText}`);
        }

        const data = await response.json();
        const content = data.message?.content || '';

        return {
            content,
            tokensUsed: data.eval_count || content.length / 4,
            provider: 'ollama',
            latencyMs: Date.now() - startTime,
        };
    }


    /**
     * Generate JSON output (with retry for parsing)
     */
    async generateJSON<T>(
        prompt: string,
        options: {
            temperature?: number;
            systemPrompt?: string;
            maxRetries?: number;
        } = {}
    ): Promise<T> {
        const maxRetries = options.maxRetries ?? 3;
        let lastError: Error | undefined;
        let currentPrompt = prompt;

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // Reduce temperature on retries for more deterministic output
                const temperature = Math.max(0.1, (options.temperature ?? 0.5) - (attempt * 0.15));

                // Simplify prompt on retries
                if (attempt > 0) {
                    currentPrompt = this.simplifyPrompt(currentPrompt, attempt);
                    console.log(`  🔄 Retry ${attempt + 1}: Using simplified prompt (temp: ${temperature.toFixed(2)})`);
                }

                // SMART ROUTING: Try Groq first (free/fast), Gemini as fallback
                let response: LLMResponse;
                const originalPrimary = this.primaryProvider;

                if (attempt < 2 && this.groq) {
                    // First 2 attempts: use Groq (saves Gemini tokens)
                    try {
                        response = await this.completeWithProvider('groq', currentPrompt, {
                            temperature,
                            systemPrompt: options.systemPrompt,
                        }, Date.now());
                    } catch {
                        // Groq failed, use Gemini
                        console.log('  📊 Groq failed, switching to Gemini for better JSON...');
                        response = await this.complete(currentPrompt, {
                            temperature,
                            systemPrompt: options.systemPrompt,
                        });
                    }
                } else {
                    // Later attempts or no Groq: use primary (Gemini)
                    response = await this.complete(currentPrompt, {
                        temperature,
                        systemPrompt: options.systemPrompt,
                    });
                }

                // Extract JSON from response
                const jsonMatch = response.content.match(/```json\n?([\s\S]*?)\n?```/) ||
                    response.content.match(/\{[\s\S]*\}/) ||
                    response.content.match(/\[[\s\S]*\]/);

                if (jsonMatch) {
                    let jsonStr = jsonMatch[1] || jsonMatch[0];
                    // Sanitize common escape issues
                    jsonStr = this.sanitizeJSON(jsonStr);
                    return this.safeJSONParse<T>(jsonStr);
                }

                // Try parsing whole response as JSON
                const sanitized = this.sanitizeJSON(response.content);
                return this.safeJSONParse<T>(sanitized);
            } catch (error) {
                lastError = error as Error;
                console.warn(`JSON generation attempt ${attempt + 1} failed:`, error);
            }
        }

        throw new Error(`Failed to generate valid JSON after ${maxRetries} attempts: ${lastError?.message}`);
    }

    /**
     * Safe JSON parse with jsonrepair fallback
     * This is the MANDATORY hardening layer for LLM JSON output
     */
    private safeJSONParse<T>(raw: string): T {
        try {
            return JSON.parse(raw) as T;
        } catch {
            // Use jsonrepair to fix common LLM JSON errors
            console.log('  🔧 Using jsonrepair to fix malformed JSON...');
            const repaired = jsonrepair(raw);
            return JSON.parse(repaired) as T;
        }
    }

    /**
     * Simplify prompt for retry attempts
     * Reduces verbosity to get more reliable JSON output
     */
    private simplifyPrompt(prompt: string, attempt: number): string {
        let simplified = prompt;

        // Remove examples on first retry
        if (attempt >= 1) {
            simplified = simplified.replace(/Example[s]?:[\s\S]*?(?=\n\n|\n#|$)/gi, '');
            simplified = simplified.replace(/For example[,:][\s\S]*?(?=\n\n|\n#|$)/gi, '');
        }

        // Truncate very long sections on second retry
        if (attempt >= 2) {
            // Keep only first 500 chars of any code blocks
            simplified = simplified.replace(/```[\s\S]{500,}?```/g, (match) => {
                return match.slice(0, 500) + '\n... (truncated)\n```';
            });
            // Add stricter instruction
            simplified = 'IMPORTANT: Respond with ONLY valid JSON. No explanations.\n\n' + simplified;
        }

        return simplified;
    }

    /**
     * Sanitize JSON string to fix common issues from LLMs
     * - Converts single quotes to double quotes (common with local models)
     * - Removes backticks used as string delimiters
     * - Escapes newlines, carriage returns, and tabs inside strings
     */
    private sanitizeJSON(jsonStr: string): string {
        // Step 1: Pre-process to convert single-quote JSON to double-quote JSON
        // This is a common issue with local LLMs like Mistral
        let preprocessed = this.convertSingleQuotesToDouble(jsonStr);

        // Step 2: Remove backticks used as string delimiters
        preprocessed = preprocessed.replace(/`([^`]*)`/g, '"$1"');

        // Step 3: Character-by-character escaping of problematic chars inside strings
        let result = '';
        let inString = false;
        let i = 0;

        while (i < preprocessed.length) {
            const char = preprocessed[i];
            const nextChar = preprocessed[i + 1];

            // Check for escape sequence
            if (char === '\\' && inString) {
                // Already escaped, pass through both chars
                result += char;
                if (nextChar) {
                    result += nextChar;
                    i += 2;
                    continue;
                }
            }

            // Track if we're inside a JSON string
            if (char === '"') {
                inString = !inString;
                result += char;
            } else if (inString) {
                // Inside a string, escape problematic characters
                if (char === '\n') {
                    result += '\\n';
                } else if (char === '\r') {
                    result += '\\r';
                } else if (char === '\t') {
                    result += '\\t';
                } else {
                    result += char;
                }
            } else {
                result += char;
            }

            i++;
        }

        return result;
    }

    /**
     * Convert single-quoted JSON to double-quoted JSON
     * Handles nested quotes and escaping properly
     */
    private convertSingleQuotesToDouble(input: string): string {
        let result = '';
        let i = 0;

        while (i < input.length) {
            const char = input[i];
            const nextChar = input[i + 1];

            // Check for single quote that's likely a JSON string delimiter
            if (char === "'") {
                // Look for context clues: is this a JSON string delimiter?
                // Check preceding context for JSON structure chars
                const prevNonSpace = this.getPrevNonWhitespace(input, i);
                const isJsonDelimiter =
                    prevNonSpace === ':' ||
                    prevNonSpace === ',' ||
                    prevNonSpace === '[' ||
                    prevNonSpace === '{' ||
                    i === 0;

                if (isJsonDelimiter) {
                    result += '"';
                } else {
                    // This might be a closing single quote for a string
                    const nextNonSpace = this.getNextNonWhitespace(input, i);
                    const isClosingDelimiter =
                        nextNonSpace === ':' ||
                        nextNonSpace === ',' ||
                        nextNonSpace === ']' ||
                        nextNonSpace === '}' ||
                        i === input.length - 1;

                    if (isClosingDelimiter) {
                        result += '"';
                    } else {
                        // Keep as escaped single quote
                        result += "\\'";
                    }
                }
            } else if (char === '\\' && nextChar === "'") {
                // Escaped single quote, convert to escaped double quote
                result += '\\"';
                i++;
            } else {
                result += char;
            }

            i++;
        }

        return result;
    }

    private getPrevNonWhitespace(str: string, index: number): string | null {
        for (let i = index - 1; i >= 0; i--) {
            if (!/\s/.test(str[i])) {
                return str[i];
            }
        }
        return null;
    }

    private getNextNonWhitespace(str: string, index: number): string | null {
        for (let i = index + 1; i < str.length; i++) {
            if (!/\s/.test(str[i])) {
                return str[i];
            }
        }
        return null;
    }

    /**
     * Check if a provider is available
     */
    isProviderAvailable(provider: LLMProvider): boolean {
        if (provider === 'gemini') return !!this.gemini;
        if (provider === 'groq') return !!this.groq;
        if (provider === 'ollama') return this.ollamaAvailable;
        return false;
    }

    /**
     * Get active providers
     */
    getActiveProviders(): LLMProvider[] {
        const providers: LLMProvider[] = [];
        if (this.ollamaAvailable) providers.push('ollama');
        if (this.gemini) providers.push('gemini');
        if (this.groq) providers.push('groq');
        return providers;
    }
}

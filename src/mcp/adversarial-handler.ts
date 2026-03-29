/**
 * REPAIR.ai - Adversarial Handler
 * 
 * Handles externally injected failures (from judges).
 * This is what makes the system demonstrably robust.
 */

import { v4 as uuid } from 'uuid';
import { AdversarialEvent, AdversarialEventType } from '../types/index.js';
import { eventBus } from '../event-bus.js';

type AdversarialCallback = (event: AdversarialEvent) => Promise<void>;

export class AdversarialHandler {
    private pendingEvents: AdversarialEvent[] = [];
    private handledEvents: AdversarialEvent[] = [];
    private onInjectionCallback?: AdversarialCallback;
    private isEnabled: boolean = true;

    /**
     * Enable adversarial mode
     */
    enable(): void {
        this.isEnabled = true;
    }

    /**
     * Disable adversarial mode
     */
    disable(): void {
        this.isEnabled = false;
    }

    /**
     * Register callback for when injection happens
     */
    onInjection(callback: AdversarialCallback): void {
        this.onInjectionCallback = callback;
    }

    /**
     * Inject a failure event (called by judges or demo)
     */
    async inject(
        type: AdversarialEventType,
        description: string,
        payload: Record<string, unknown> = {},
        injectedBy: 'judge' | 'demo' | 'test' = 'judge'
    ): Promise<AdversarialEvent> {
        if (!this.isEnabled) {
            throw new Error('Adversarial mode is disabled');
        }

        const event: AdversarialEvent = {
            id: uuid(),
            type,
            description,
            payload,
            timestamp: Date.now(),
            injectedBy,
        };

        this.pendingEvents.push(event);

        // Emit event for UI
        eventBus.emit('adversarial:injected', event);

        // Call handler if registered
        if (this.onInjectionCallback) {
            await this.onInjectionCallback(event);
        }

        return event;
    }

    /**
     * Check if there are pending adversarial events
     */
    hasPendingEvents(): boolean {
        return this.pendingEvents.length > 0;
    }

    /**
     * Get and clear pending events
     */
    getPendingEvents(): AdversarialEvent[] {
        const events = [...this.pendingEvents];
        this.pendingEvents = [];
        return events;
    }

    /**
     * Mark an event as handled
     */
    markHandled(eventId: string, response: string): void {
        const eventIndex = this.pendingEvents.findIndex(e => e.id === eventId);
        if (eventIndex !== -1) {
            const event = this.pendingEvents[eventIndex];
            this.pendingEvents.splice(eventIndex, 1);
            this.handledEvents.push(event);

            eventBus.emit('adversarial:handled', { event, response });
        }
    }

    /**
     * Generate failure payload based on type
     */
    generatePayload(type: AdversarialEventType): Record<string, unknown> {
        switch (type) {
            case 'inject_error':
                return {
                    error: 'Injected error for testing',
                    code: 'ADVERSARIAL_ERROR',
                    file: 'src/index.ts',
                    line: Math.floor(Math.random() * 100) + 1,
                };

            case 'corrupt_file':
                return {
                    file: 'package.json',
                    corruption: 'Missing closing brace',
                    originalContent: '{ "name": "test" }',
                    corruptedContent: '{ "name": "test"',
                };

            case 'flaky_test':
                return {
                    testName: 'should handle edge case',
                    failureRate: 0.3,
                    reason: 'Race condition in async operation',
                };

            case 'new_failure':
                return {
                    type: 'ReferenceError',
                    message: 'undefined is not a function',
                    stack: 'at Object.<anonymous> (test.js:42:5)',
                };

            case 'dependency_break':
                return {
                    package: 'some-package',
                    version: '2.0.0',
                    breaking_change: 'API signature changed',
                    previousVersion: '1.5.0',
                };

            case 'timeout_spike':
                return {
                    operation: 'database query',
                    normalMs: 50,
                    currentMs: 30000,
                    reason: 'Network latency spike',
                };

            default:
                return {};
        }
    }

    /**
     * Get summary of adversarial activity
     */
    getSummary(): {
        totalInjected: number;
        totalHandled: number;
        pending: number;
        byType: Record<string, number>;
        averageResponseTime: number;
    } {
        const byType: Record<string, number> = {};

        for (const event of [...this.handledEvents, ...this.pendingEvents]) {
            byType[event.type] = (byType[event.type] || 0) + 1;
        }

        // Calculate average response time (based on handled events)
        let totalResponseTime = 0;
        let responseTimes = 0;

        for (let i = 0; i < this.handledEvents.length; i++) {
            const injectedAt = this.handledEvents[i].timestamp;
            // In a real system, we'd track when it was handled
            totalResponseTime += Date.now() - injectedAt;
            responseTimes++;
        }

        return {
            totalInjected: this.handledEvents.length + this.pendingEvents.length,
            totalHandled: this.handledEvents.length,
            pending: this.pendingEvents.length,
            byType,
            averageResponseTime: responseTimes > 0 ? totalResponseTime / responseTimes : 0,
        };
    }

    /**
     * Clear all events
     */
    clear(): void {
        this.pendingEvents = [];
        this.handledEvents = [];
    }
}

// Pre-built adversarial scenarios for demo
export const ADVERSARIAL_SCENARIOS = {
    dependencyBreak: {
        type: 'dependency_break' as AdversarialEventType,
        description: 'Breaking change in a dependency',
        payload: {
            package: 'axios',
            version: '2.0.0',
            breaking_change: 'Response structure changed from data to body',
        },
    },
    flakyTest: {
        type: 'flaky_test' as AdversarialEventType,
        description: 'Test becomes flaky mid-repair',
        payload: {
            testName: 'should process requests concurrently',
            failureRate: 0.4,
            reason: 'Timing-dependent assertion',
        },
    },
    newError: {
        type: 'new_failure' as AdversarialEventType,
        description: 'New error introduced while fixing another',
        payload: {
            type: 'TypeError',
            message: "Cannot read property 'map' of undefined",
            causedBy: 'Previous fix introduced null reference',
        },
    },
    cascadingFailure: {
        type: 'inject_error' as AdversarialEventType,
        description: 'Fixing one issue causes another',
        payload: {
            originalFix: 'Updated lodash to 4.x',
            newIssue: 'Peer dependency conflict with react-scripts',
        },
    },
};

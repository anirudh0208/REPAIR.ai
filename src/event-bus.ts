/**
 * REPAIR.ai - Event Bus
 * 
 * Central event bus for inter-component communication.
 * This enables loose coupling between layers.
 */

type EventHandler<T = unknown> = (data: T) => void | Promise<void>;

interface EventMap {
    // Observation events
    'evidence:extracted': import('./types/index.js').StructuredEvidence;
    'evidence:added': import('./types/index.js').Evidence;
    'evidence:new': import('./types/index.js').Evidence;

    // Hypothesis events
    'hypothesis:generated': import('./types/index.js').Hypothesis[];
    'hypothesis:updated': import('./types/index.js').Hypothesis;
    'hypothesis:rejected': { hypothesis: import('./types/index.js').Hypothesis; reason: string };
    'hypothesis:confirmed': import('./types/index.js').Hypothesis;

    // Tournament events
    'tournament:updated': import('./types/index.js').TournamentState;
    'tournament:leader-changed': import('./types/index.js').Hypothesis;

    // Action events
    'action:planned': import('./types/index.js').Action;
    'action:started': import('./types/index.js').Action;
    'action:completed': import('./types/index.js').ActionOutcome;

    // State events
    'state:updated': import('./types/index.js').AgentState;
    'state:snapshot': import('./types/index.js').StateSnapshot;

    // Adversarial events
    'adversarial:injected': import('./types/index.js').AdversarialEvent;
    'adversarial:handled': { event: import('./types/index.js').AdversarialEvent; response: string };
    'adversarial:requested': { type: string; description: string; payload: unknown };

    // Safety events
    'safety:violation': import('./types/index.js').SafetyViolation;
    'safety:warning': string;

    // Reflection events
    'reflection:started': { hypothesisId: string; outcome: import('./types/index.js').ActionOutcome };
    'reflection:completed': { hypothesisId: string; newConfidence: number; reason: string };

    // Termination events
    'repair:started': { goal: string; timestamp: number };
    'repair:completed': { success: boolean; reason: import('./types/index.js').TerminationReason; fixDescription?: string; failureSuggestions?: string[] };

    // Error events
    'error': Error;
}

class EventBus {
    private handlers: Map<string, Set<EventHandler>> = new Map();
    private eventHistory: { event: string; data: unknown; timestamp: number }[] = [];
    private maxHistorySize = 1000;

    /**
     * Subscribe to an event
     */
    on<K extends keyof EventMap>(event: K, handler: EventHandler<EventMap[K]>): () => void {
        if (!this.handlers.has(event)) {
            this.handlers.set(event, new Set());
        }
        this.handlers.get(event)!.add(handler as EventHandler);

        // Return unsubscribe function
        return () => {
            this.handlers.get(event)?.delete(handler as EventHandler);
        };
    }

    /**
     * Subscribe to an event for one emission only
     */
    once<K extends keyof EventMap>(event: K, handler: EventHandler<EventMap[K]>): void {
        const wrappedHandler: EventHandler<EventMap[K]> = (data) => {
            this.off(event, wrappedHandler);
            handler(data);
        };
        this.on(event, wrappedHandler);
    }

    /**
     * Unsubscribe from an event
     */
    off<K extends keyof EventMap>(event: K, handler: EventHandler<EventMap[K]>): void {
        this.handlers.get(event)?.delete(handler as EventHandler);
    }

    /**
     * Emit an event
     */
    async emit<K extends keyof EventMap>(event: K, data: EventMap[K]): Promise<void> {
        // Store in history for time-travel
        this.eventHistory.push({
            event,
            data,
            timestamp: Date.now(),
        });

        // Trim history if needed
        if (this.eventHistory.length > this.maxHistorySize) {
            this.eventHistory = this.eventHistory.slice(-this.maxHistorySize);
        }

        // Notify handlers
        const handlers = this.handlers.get(event);
        if (handlers) {
            for (const handler of handlers) {
                try {
                    await handler(data);
                } catch (error) {
                    console.error(`Error in event handler for ${event}:`, error);
                    // Emit error event (but don't recurse if this is already an error)
                    if (event !== 'error') {
                        this.emit('error', error as Error);
                    }
                }
            }
        }
    }

    /**
     * Get event history for time-travel replay
     */
    getHistory(since?: number): { event: string; data: unknown; timestamp: number }[] {
        if (since) {
            return this.eventHistory.filter(e => e.timestamp >= since);
        }
        return [...this.eventHistory];
    }

    /**
     * Clear event history
     */
    clearHistory(): void {
        this.eventHistory = [];
    }

    /**
     * Get all registered event types
     */
    getRegisteredEvents(): string[] {
        return Array.from(this.handlers.keys());
    }
}

// Singleton instance
export const eventBus = new EventBus();

// Export type for use in other modules
export type { EventMap };

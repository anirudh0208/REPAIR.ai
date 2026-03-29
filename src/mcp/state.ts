/**
 * REPAIR.ai - Agent State Manager
 * 
 * Manages agent state with full history for time-travel debugging.
 * This is what enables the "Belief Revision Replay" feature.
 */

import { v4 as uuid } from 'uuid';
import {
    AgentState,
    StateSnapshot,
    Hypothesis,
    Action,
    ActionOutcome,
    TournamentState,
    TerminationReason,
    ConfidencePoint,
} from '../types/index.js';
import { eventBus } from '../event-bus.js';

export class AgentStateManager {
    private currentState: AgentState;
    private stateHistory: StateSnapshot[] = [];
    private maxHistorySize: number = 500;

    constructor(goal: string, maxAttempts: number = 10) {
        this.currentState = this.createInitialState(goal, maxAttempts);
        this.snapshot('repair:started', `Repair started with goal: ${goal}`);
    }

    /**
     * Create initial empty state
     */
    private createInitialState(goal: string, maxAttempts: number): AgentState {
        return {
            id: uuid(),
            timestamp: Date.now(),
            attemptNumber: 0,
            maxAttempts,
            currentGoal: goal,
            activeHypotheses: [],
            rejectedHypotheses: [],
            currentAction: null,
            lastActionOutcome: null,
            tournamentState: {
                round: 0,
                hypotheses: [],
                rankings: [],
                eliminated: [],
                leader: null,
            },
            terminationReason: null,
            isComplete: false,
        };
    }

    /**
     * Take a snapshot of current state
     */
    snapshot(eventType: StateSnapshot['eventType'], eventDescription: string): void {
        const snapshot: StateSnapshot = {
            id: uuid(),
            timestamp: Date.now(),
            state: JSON.parse(JSON.stringify(this.currentState)), // Deep clone
            eventType,
            eventDescription,
        };

        this.stateHistory.push(snapshot);

        // Trim history if needed
        if (this.stateHistory.length > this.maxHistorySize) {
            this.stateHistory = this.stateHistory.slice(-this.maxHistorySize);
        }

        // Emit state update
        eventBus.emit('state:snapshot', snapshot);
        eventBus.emit('state:updated', this.currentState);
    }

    /**
     * Get current state (immutable copy)
     */
    getState(): AgentState {
        return JSON.parse(JSON.stringify(this.currentState));
    }

    /**
     * Get state at a specific timestamp (time-travel)
     */
    getStateAt(timestamp: number): AgentState | undefined {
        // Find the closest snapshot before or at the timestamp
        const snapshot = [...this.stateHistory]
            .reverse()
            .find(s => s.timestamp <= timestamp);

        return snapshot?.state;
    }

    /**
     * Get state at a specific snapshot index
     */
    getStateAtIndex(index: number): StateSnapshot | undefined {
        return this.stateHistory[index];
    }

    /**
     * Get all state history
     */
    getHistory(): StateSnapshot[] {
        return [...this.stateHistory];
    }

    /**
     * Get history since a timestamp
     */
    getHistorySince(timestamp: number): StateSnapshot[] {
        return this.stateHistory.filter(s => s.timestamp >= timestamp);
    }

    /**
     * Get confidence evolution for a hypothesis
     */
    getConfidenceEvolution(hypothesisId: string): ConfidencePoint[] {
        const points: ConfidencePoint[] = [];

        for (const snapshot of this.stateHistory) {
            const hypothesis = [
                ...snapshot.state.activeHypotheses,
                ...snapshot.state.rejectedHypotheses,
            ].find(h => h.id === hypothesisId);

            if (hypothesis) {
                const lastPoint = points[points.length - 1];
                if (!lastPoint || lastPoint.value !== hypothesis.confidence) {
                    points.push({
                        timestamp: snapshot.timestamp,
                        value: hypothesis.confidence,
                        reason: snapshot.eventDescription,
                        evidenceIds: hypothesis.supportingEvidence.map(e => e.id),
                    });
                }
            }
        }

        return points;
    }

    /**
     * Add hypotheses from generation
     */
    addHypotheses(hypotheses: Hypothesis[]): void {
        this.currentState.activeHypotheses.push(...hypotheses);
        this.currentState.tournamentState.hypotheses = [...this.currentState.activeHypotheses];
        this.currentState.tournamentState.round++;
        this.updateRankings();
        this.updateLeader();
        this.currentState.timestamp = Date.now();

        this.snapshot('hypothesis_generated', `Generated ${hypotheses.length} new hypotheses`);
        eventBus.emit('hypothesis:generated', hypotheses);
        eventBus.emit('tournament:updated', this.currentState.tournamentState);
    }

    /**
     * Clear active hypotheses (used when re-observing with new evidence)
     */
    clearActiveHypotheses(): void {
        this.currentState.activeHypotheses = [];
        this.currentState.tournamentState.hypotheses = [];
        this.currentState.timestamp = Date.now();
        this.snapshot('hypotheses_cleared', 'Cleared hypotheses for re-observation');
        eventBus.emit('tournament:updated', this.currentState.tournamentState);
    }

    /**
     * Clear rejected hypotheses (used when evidence changes significantly)
     */
    clearRejectedHypotheses(): void {
        this.currentState.rejectedHypotheses = [];
        this.currentState.timestamp = Date.now();
    }

    /**
     * Update a hypothesis
     */
    updateHypothesis(hypothesisId: string, updates: Partial<Hypothesis>): void {
        const hypothesis = this.currentState.activeHypotheses.find(h => h.id === hypothesisId);
        if (hypothesis) {
            // Track confidence change
            if (updates.confidence !== undefined && updates.confidence !== hypothesis.confidence) {
                hypothesis.confidenceHistory.push({
                    timestamp: Date.now(),
                    value: updates.confidence,
                    reason: updates.rationale || 'Updated',
                    evidenceIds: hypothesis.supportingEvidence.map(e => e.id),
                });
            }

            Object.assign(hypothesis, updates);
            hypothesis.updatedAt = Date.now();

            this.updateRankings();
            this.updateLeader();
            this.currentState.timestamp = Date.now();

            this.snapshot('hypothesis_updated', `Updated hypothesis: ${hypothesis.description.slice(0, 50)}`);
            eventBus.emit('hypothesis:updated', hypothesis);
            eventBus.emit('tournament:updated', this.currentState.tournamentState);
        }
    }

    /**
     * Reject a hypothesis
     */
    rejectHypothesis(hypothesisId: string, reason: string): void {
        const index = this.currentState.activeHypotheses.findIndex(h => h.id === hypothesisId);
        if (index !== -1) {
            const hypothesis = this.currentState.activeHypotheses[index];
            hypothesis.status = 'rejected';
            hypothesis.rejectionReason = reason;
            hypothesis.updatedAt = Date.now();

            // Move to rejected list
            this.currentState.rejectedHypotheses.push(hypothesis);
            this.currentState.activeHypotheses.splice(index, 1);

            // Update tournament
            this.currentState.tournamentState.eliminated.push({
                id: hypothesisId,
                reason,
                eliminatedAt: Date.now(),
            });
            this.currentState.tournamentState.hypotheses = [...this.currentState.activeHypotheses];

            this.updateRankings();
            this.updateLeader();
            this.currentState.timestamp = Date.now();

            this.snapshot('hypothesis_updated', `Rejected hypothesis: ${reason}`);
            eventBus.emit('hypothesis:rejected', { hypothesis, reason });
            eventBus.emit('tournament:updated', this.currentState.tournamentState);
        }
    }

    /**
     * Confirm a hypothesis as correct
     */
    confirmHypothesis(hypothesisId: string): void {
        const hypothesis = this.currentState.activeHypotheses.find(h => h.id === hypothesisId);
        if (hypothesis) {
            hypothesis.status = 'confirmed';
            hypothesis.confidence = 1.0;
            hypothesis.updatedAt = Date.now();

            this.currentState.timestamp = Date.now();
            this.snapshot('hypothesis_updated', `Confirmed hypothesis: ${hypothesis.description.slice(0, 50)}`);
            eventBus.emit('hypothesis:confirmed', hypothesis);
        }
    }

    /**
     * Set current action
     */
    setCurrentAction(action: Action): void {
        this.currentState.currentAction = action;
        this.currentState.timestamp = Date.now();

        // Update hypothesis status
        const hypothesis = this.currentState.activeHypotheses.find(h => h.id === action.hypothesisId);
        if (hypothesis) {
            hypothesis.status = 'testing';
            hypothesis.testCount++;
        }

        eventBus.emit('action:started', action);
    }

    /**
     * Record action outcome
     */
    recordOutcome(outcome: ActionOutcome): void {
        this.currentState.lastActionOutcome = outcome;
        this.currentState.currentAction = null;
        this.currentState.attemptNumber++;
        this.currentState.timestamp = Date.now();

        this.snapshot('action_executed', `Action completed: ${outcome.type}`);
        eventBus.emit('action:completed', outcome);
    }

    /**
     * Update rankings based on confidence scores
     */
    private updateRankings(): void {
        const sorted = [...this.currentState.activeHypotheses]
            .sort((a, b) => b.confidence - a.confidence);

        const previousRankings = new Map(
            this.currentState.tournamentState.rankings.map(r => [r.id, r.rank])
        );

        this.currentState.tournamentState.rankings = sorted.map((h, index) => {
            const previousRank = previousRankings.get(h.id);
            let trend: 'up' | 'down' | 'stable' = 'stable';

            if (previousRank !== undefined) {
                if (index + 1 < previousRank) trend = 'up';
                else if (index + 1 > previousRank) trend = 'down';
            }

            return { id: h.id, rank: index + 1, trend };
        });
    }

    /**
     * Update tournament leader
     */
    private updateLeader(): void {
        const previousLeader = this.currentState.tournamentState.leader;
        const sorted = [...this.currentState.activeHypotheses]
            .sort((a, b) => b.confidence - a.confidence);

        this.currentState.tournamentState.leader = sorted[0] || null;

        if (
            this.currentState.tournamentState.leader &&
            previousLeader?.id !== this.currentState.tournamentState.leader.id
        ) {
            eventBus.emit('tournament:leader-changed', this.currentState.tournamentState.leader);
        }
    }

    /**
     * Get the leading hypothesis
     */
    getLeader(): Hypothesis | null {
        return this.currentState.tournamentState.leader;
    }

    /**
     * Check if max attempts reached
     */
    isMaxAttemptsReached(): boolean {
        return this.currentState.attemptNumber >= this.currentState.maxAttempts;
    }

    /**
     * Check if there are viable hypotheses
     */
    hasViableHypotheses(): boolean {
        return this.currentState.activeHypotheses.length > 0;
    }

    /**
     * Mark repair as complete
     */
    complete(reason: TerminationReason, fixDescription?: string): void {
        this.currentState.terminationReason = reason;
        this.currentState.isComplete = true;
        this.currentState.timestamp = Date.now();

        this.snapshot(
            reason === 'success' ? 'action_executed' : 'reflection_complete',
            `Repair completed: ${reason}`
        );

        // Generate contextual suggestions based on actual hypotheses when failing
        let failureSuggestions: string[] = [];
        if (reason !== 'success') {
            // Get the top hypotheses that were tried
            const topHypotheses = this.currentState.activeHypotheses
                .sort((a, b) => b.confidence - a.confidence)
                .slice(0, 3);

            // Get rejection reasons from rejected hypotheses
            const rejectedReasons = this.currentState.rejectedHypotheses
                .slice(-3)
                .map(h => h.rationale)
                .filter(Boolean);

            // Build contextual suggestions
            if (topHypotheses.length > 0) {
                failureSuggestions.push(`Review hypothesis: "${topHypotheses[0].description}" (${Math.round(topHypotheses[0].confidence * 100)}% confidence)`);
            }

            if (rejectedReasons.length > 0) {
                failureSuggestions.push(`Previous attempts failed because: ${rejectedReasons[0]}`);
            }

            // Add specific suggestions based on error category
            const leader = this.currentState.tournamentState.leader;
            if (leader) {
                if (leader.category === 'type_error') {
                    failureSuggestions.push('Check TypeScript type definitions and interface compatibility');
                } else if (leader.category === 'dependency_missing') {
                    failureSuggestions.push('Verify package.json dependencies are correctly spelled and versioned');
                } else if (leader.category === 'compilation_error') {
                    failureSuggestions.push('Review syntax errors in the flagged source files');
                }
            }

            // Add info about the leader hypothesis
            if (topHypotheses.length > 1) {
                failureSuggestions.push(`Also consider: "${topHypotheses[1].description}"`);
            }

            // Always add a fallback
            failureSuggestions.push('Run npm run build to see the exact error messages');
        }

        eventBus.emit('repair:completed', {
            success: reason === 'success',
            reason,
            fixDescription: fixDescription || (reason === 'success' ? 'Issue resolved' : undefined),
            failureSuggestions: failureSuggestions.length > 0 ? failureSuggestions : undefined,
        });
    }

    /**
     * Check if repair is complete
     */
    isComplete(): boolean {
        return this.currentState.isComplete;
    }

    /**
     * Get tournament state
     */
    getTournamentState(): TournamentState {
        return { ...this.currentState.tournamentState };
    }

    /**
     * Get timeline data for UI
     */
    getTimelineData(): {
        id: string;
        timestamp: number;
        type: string;
        description: string;
        hypothesesCount: number;
        leaderId?: string;
        leaderConfidence?: number;
    }[] {
        return this.stateHistory.map(s => ({
            id: s.id,
            timestamp: s.timestamp,
            type: s.eventType,
            description: s.eventDescription,
            hypothesesCount: s.state.activeHypotheses.length,
            leaderId: s.state.tournamentState.leader?.id,
            leaderConfidence: s.state.tournamentState.leader?.confidence,
        }));
    }
}

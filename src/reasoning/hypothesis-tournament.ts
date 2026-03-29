/**
 * REPAIR.ai - Hypothesis Tournament
 * 
 * Visual competition system for hypotheses.
 * This is the main "intelligence proof" - shows multi-hypothesis competition live.
 */

import {
    Hypothesis,
    Evidence,
    TournamentState,
} from '../types/index.js';
import { eventBus } from '../event-bus.js';

interface TournamentRanking {
    id: string;
    rank: number;
    score: number;
    trend: 'up' | 'down' | 'stable';
    trendAmount: number;
}

export interface TournamentVisualization {
    round: number;
    rankings: {
        hypothesis: Hypothesis;
        rank: number;
        score: number;
        trend: 'up' | 'down' | 'stable';
        barWidth: number; // 0-100 for progress bar
        isLeader: boolean;
        isEliminated: boolean;
    }[];
    eliminated: {
        hypothesis: Hypothesis;
        reason: string;
        eliminatedAt: number;
        round: number;
    }[];
    history: {
        round: number;
        rankings: TournamentRanking[];
        timestamp: number;
    }[];
}

export class HypothesisTournament {
    private hypotheses: Map<string, Hypothesis> = new Map();
    private rankings: TournamentRanking[] = [];
    private eliminated: { id: string; reason: string; eliminatedAt: number; round: number }[] = [];
    private round: number = 0;
    private history: { round: number; rankings: TournamentRanking[]; timestamp: number }[] = [];

    /**
     * Add hypotheses to the tournament
     */
    addHypotheses(hypotheses: Hypothesis[]): void {
        for (const h of hypotheses) {
            this.hypotheses.set(h.id, h);
        }
        this.updateRankings();
        this.round++;
        this.saveHistory();
    }

    /**
     * Update a hypothesis (e.g., after action outcome)
     */
    updateHypothesis(id: string, updates: Partial<Hypothesis>): void {
        const hypothesis = this.hypotheses.get(id);
        if (hypothesis) {
            Object.assign(hypothesis, updates);
            hypothesis.updatedAt = Date.now();
            this.updateRankings();
        }
    }

    /**
     * Update scores based on new evidence
     */
    updateScores(newEvidence: Evidence[]): void {
        for (const [id, hypothesis] of this.hypotheses) {
            // Check how evidence affects each hypothesis
            for (const evidence of newEvidence) {
                const alignment = this.calculateEvidenceAlignment(hypothesis, evidence);

                if (alignment > 0) {
                    // Evidence supports hypothesis
                    hypothesis.supportingEvidence.push(evidence);
                    hypothesis.confidence = Math.min(0.99, hypothesis.confidence * (1 + alignment * 0.1));
                } else if (alignment < 0) {
                    // Evidence contradicts hypothesis
                    hypothesis.contradictingEvidence.push(evidence);
                    hypothesis.confidence = Math.max(0.01, hypothesis.confidence * (1 + alignment * 0.1));
                }

                hypothesis.confidenceHistory.push({
                    timestamp: Date.now(),
                    value: hypothesis.confidence,
                    reason: `Evidence update: ${evidence.content.slice(0, 30)}...`,
                    evidenceIds: [evidence.id],
                });
            }
        }

        this.updateRankings();
        this.round++;
        this.saveHistory();

        eventBus.emit('tournament:updated', this.getState());
    }

    /**
     * Calculate how well evidence aligns with a hypothesis
     */
    private calculateEvidenceAlignment(hypothesis: Hypothesis, evidence: Evidence): number {
        // Category match
        if (evidence.category === hypothesis.category) {
            return evidence.confidence;
        }

        // Contradictory categories
        const contradictions: Record<string, string[]> = {
            'dependency_conflict': ['environment_issue', 'runtime_error'],
            'type_error': ['network_error', 'permission_denied'],
            'test_flaky': ['compilation_error', 'dependency_missing'],
        };

        if (contradictions[hypothesis.category]?.includes(evidence.category)) {
            return -evidence.confidence;
        }

        return 0; // Neutral
    }

    /**
     * Eliminate a hypothesis
     */
    eliminate(id: string, reason: string): void {
        const hypothesis = this.hypotheses.get(id);
        if (hypothesis) {
            hypothesis.status = 'rejected';
            hypothesis.rejectionReason = reason;

            this.eliminated.push({
                id,
                reason,
                eliminatedAt: Date.now(),
                round: this.round,
            });

            this.hypotheses.delete(id);
            this.updateRankings();

            eventBus.emit('hypothesis:rejected', { hypothesis, reason });
            eventBus.emit('tournament:updated', this.getState());
        }
    }

    /**
     * Update rankings based on confidence scores
     */
    private updateRankings(): void {
        const previousRankings = new Map(this.rankings.map(r => [r.id, r]));

        const sorted = Array.from(this.hypotheses.values())
            .sort((a, b) => b.confidence - a.confidence);

        this.rankings = sorted.map((h, index) => {
            const previous = previousRankings.get(h.id);
            const previousRank = previous?.rank ?? index + 1;
            const previousScore = previous?.score ?? h.confidence;

            let trend: 'up' | 'down' | 'stable' = 'stable';
            if (previousRank > index + 1) trend = 'up';
            else if (previousRank < index + 1) trend = 'down';

            return {
                id: h.id,
                rank: index + 1,
                score: h.confidence,
                trend,
                trendAmount: Math.abs(h.confidence - previousScore),
            };
        });
    }

    /**
     * Save current rankings to history
     */
    private saveHistory(): void {
        this.history.push({
            round: this.round,
            rankings: [...this.rankings],
            timestamp: Date.now(),
        });

        // Keep last 50 rounds
        if (this.history.length > 50) {
            this.history = this.history.slice(-50);
        }
    }

    /**
     * Get the current leader
     */
    getLeader(): Hypothesis | null {
        const leader = this.rankings[0];
        return leader ? this.hypotheses.get(leader.id) || null : null;
    }

    /**
     * Get tournament state
     */
    getState(): TournamentState {
        return {
            round: this.round,
            hypotheses: Array.from(this.hypotheses.values()),
            rankings: this.rankings.map(r => ({
                id: r.id,
                rank: r.rank,
                trend: r.trend,
            })),
            eliminated: this.eliminated,
            leader: this.getLeader(),
        };
    }

    /**
     * Get visualization data for UI
     */
    getVisualizationData(): TournamentVisualization {
        const maxScore = Math.max(
            ...Array.from(this.hypotheses.values()).map(h => h.confidence),
            0.01
        );

        const eliminatedHypotheses = this.eliminated.map(e => {
            // Try to find in history
            const lastState = this.history.find(h =>
                h.rankings.some(r => r.id === e.id)
            );
            const ranking = lastState?.rankings.find(r => r.id === e.id);

            return {
                hypothesis: {
                    id: e.id,
                    description: `Eliminated hypothesis`,
                    confidence: ranking?.score || 0,
                    status: 'rejected' as const,
                    category: 'unknown' as const,
                    supportingEvidence: [],
                    contradictingEvidence: [],
                    rationale: '',
                    suggestedFix: '',
                    createdAt: 0,
                    updatedAt: e.eliminatedAt,
                    confidenceHistory: [],
                    rejectionReason: e.reason,
                    testCount: 0,
                },
                reason: e.reason,
                eliminatedAt: e.eliminatedAt,
                round: e.round,
            };
        });

        return {
            round: this.round,
            rankings: this.rankings.map((r, index) => {
                const hypothesis = this.hypotheses.get(r.id)!;
                return {
                    hypothesis,
                    rank: r.rank,
                    score: r.score,
                    trend: r.trend,
                    barWidth: (r.score / maxScore) * 100,
                    isLeader: index === 0,
                    isEliminated: false,
                };
            }),
            eliminated: eliminatedHypotheses,
            history: this.history,
        };
    }

    /**
     * Get confidence evolution for a hypothesis
     */
    getConfidenceEvolution(id: string): { round: number; score: number; timestamp: number }[] {
        return this.history
            .filter(h => h.rankings.some(r => r.id === id))
            .map(h => {
                const ranking = h.rankings.find(r => r.id === id)!;
                return {
                    round: h.round,
                    score: ranking.score,
                    timestamp: h.timestamp,
                };
            });
    }

    /**
     * Format tournament for console display
     */
    formatForConsole(): string {
        const lines: string[] = [
            `\n╔══════════════════════════════════════════════════════════════╗`,
            `║  🏆 HYPOTHESIS TOURNAMENT - Round ${this.round.toString().padStart(2)}                         ║`,
            `╠══════════════════════════════════════════════════════════════╣`,
        ];

        for (const ranking of this.rankings.slice(0, 5)) {
            const hypothesis = this.hypotheses.get(ranking.id)!;
            const medal = ranking.rank === 1 ? '🥇' : ranking.rank === 2 ? '🥈' : ranking.rank === 3 ? '🥉' : '  ';
            const trendIcon = ranking.trend === 'up' ? '⬆️' : ranking.trend === 'down' ? '⬇️' : '➡️';
            const barLength = Math.max(0, Math.min(20, Math.round(ranking.score * 20)));
            const bar = '█'.repeat(barLength) + '░'.repeat(Math.max(0, 20 - barLength));
            const desc = hypothesis.description.slice(0, 28).padEnd(28);

            lines.push(`║  ${medal} ${desc} [${bar}] ${(ranking.score * 100).toFixed(0).padStart(3)}% ${trendIcon}    ║`);
        }

        if (this.eliminated.length > 0) {
            lines.push(`╠──────────────────────────────────────────────────────────────╣`);
            lines.push(`║  ❌ Eliminated: ${this.eliminated.length} hypothesis(es)                            ║`);
        }

        lines.push(`╚══════════════════════════════════════════════════════════════╝\n`);

        return lines.join('\n');
    }

    /**
     * Reset tournament
     */
    reset(): void {
        this.hypotheses.clear();
        this.rankings = [];
        this.eliminated = [];
        this.round = 0;
        this.history = [];
    }
}

/**
 * REPAIR.ai - Reasoning Engine
 * 
 * Main orchestrator for the cognitive layer.
 * Coordinates hypothesis generation, tournament, and reflection.
 */

import {
    StructuredEvidence,
    Hypothesis,
    Action,
    ActionOutcome,
    Evidence,
    LLMProvider,
} from '../types/index.js';
import { LLMClient } from './llm-client.js';
import { HypothesisGenerator } from './hypothesis-generator.js';
import { HypothesisTournament } from './hypothesis-tournament.js';
import { ConfidenceAssigner } from './confidence-assigner.js';
import { ReflectionModule } from './reflection-module.js';
import { eventBus } from '../event-bus.js';

export class ReasoningEngine {
    private llm: LLMClient;
    private generator: HypothesisGenerator;
    private tournament: HypothesisTournament;
    private confidenceAssigner: ConfidenceAssigner;
    private reflection: ReflectionModule;

    constructor(geminiKey?: string, groqKey?: string, primary: LLMProvider = 'ollama') {
        this.llm = new LLMClient(geminiKey, groqKey, primary);
        this.generator = new HypothesisGenerator(this.llm);
        this.tournament = new HypothesisTournament();
        this.confidenceAssigner = new ConfidenceAssigner();
        this.reflection = new ReflectionModule(this.llm);
    }

    /**
     * Generate hypotheses from evidence
     */
    async generateHypotheses(
        evidence: StructuredEvidence,
        rejectedHypotheses: Hypothesis[] = []
    ): Promise<Hypothesis[]> {
        console.log('  🧠 Generating competing hypotheses...');

        let hypotheses: Hypothesis[];

        try {
            hypotheses = await this.generator.generate(evidence, rejectedHypotheses);
        } catch (error) {
            console.warn('  ⚠️ LLM hypothesis generation failed, using fallback hypothesis');
            // Create a fallback hypothesis that will trigger deterministic fixes
            hypotheses = [{
                id: crypto.randomUUID(),
                description: 'Possible dependency or package.json issue',
                confidence: 0.6,  // Decimal format (0-1), not percentage
                status: 'active',
                category: 'dependency_missing',
                supportingEvidence: [],
                contradictingEvidence: [],
                rationale: 'Fallback hypothesis when LLM is unavailable - checking for common issues',
                suggestedFix: 'Check package.json for typos or missing dependencies',
                confidenceHistory: [{
                    timestamp: Date.now(),
                    value: 0.6,  // Decimal format
                    reason: 'Fallback hypothesis',
                    evidenceIds: [],
                }],
                createdAt: Date.now(),
                updatedAt: Date.now(),
                testCount: 0,
            }];
        }

        // Add to tournament
        this.tournament.addHypotheses(hypotheses);

        // Log tournament state
        console.log(this.tournament.formatForConsole());

        eventBus.emit('hypothesis:generated', hypotheses);

        return hypotheses;
    }

    /**
     * Update hypotheses based on new evidence
     */
    updateWithEvidence(evidence: Evidence[]): void {
        this.tournament.updateScores(evidence);
        console.log(this.tournament.formatForConsole());
    }

    /**
     * Reflect on an action outcome and update beliefs
     */
    async reflectOnOutcome(
        hypothesis: Hypothesis,
        outcome: ActionOutcome
    ): Promise<{
        newConfidence: number;
        shouldReject: boolean;
        rejectionReason?: string;
        insights: string;
    }> {
        console.log('  🔍 Reflecting on outcome...');

        const reflection = await this.reflection.reflect(hypothesis, outcome);

        // Update tournament
        if (reflection.shouldReject) {
            this.tournament.eliminate(hypothesis.id, reflection.rejectionReason || 'Failed test');
        } else {
            this.tournament.updateHypothesis(hypothesis.id, {
                confidence: reflection.newConfidence,
                rationale: reflection.insights,
            });
        }

        // Log insights
        console.log(`  📝 Insight: ${reflection.insights}`);
        if (reflection.suggestedNextSteps.length > 0) {
            console.log(`  📋 Next steps: ${reflection.suggestedNextSteps.join(', ')}`);
        }

        eventBus.emit('reflection:completed', {
            hypothesisId: hypothesis.id,
            newConfidence: reflection.newConfidence,
            reason: reflection.insights,
        });

        return reflection;
    }

    /**
     * Get the current tournament leader
     */
    getLeader(): Hypothesis | null {
        return this.tournament.getLeader();
    }

    /**
     * Get tournament visualization data
     */
    getTournamentVisualization() {
        return this.tournament.getVisualizationData();
    }

    /**
     * Get tournament state
     */
    getTournamentState() {
        return this.tournament.getState();
    }

    /**
     * Get confidence evolution for a hypothesis
     */
    getConfidenceEvolution(hypothesisId: string) {
        return this.tournament.getConfidenceEvolution(hypothesisId);
    }

    /**
     * Check if a hypothesis should be rejected
     */
    shouldReject(hypothesis: Hypothesis) {
        return this.confidenceAssigner.shouldReject(hypothesis);
    }

    /**
     * Generate failure autopsy
     */
    async generateAutopsy(hypothesis: Hypothesis, outcomes: ActionOutcome[]) {
        return this.reflection.generateAutopsy(hypothesis, outcomes);
    }

    /**
     * Reset the reasoning engine
     */
    reset(): void {
        this.tournament.reset();
    }

    /**
     * Get the LLM client for external use
     */
    getLLMClient(): LLMClient {
        return this.llm;
    }
}

// Export all reasoning components
export { LLMClient } from './llm-client.js';
export { HypothesisGenerator } from './hypothesis-generator.js';
export { HypothesisTournament } from './hypothesis-tournament.js';
export { ConfidenceAssigner } from './confidence-assigner.js';
export { ReflectionModule } from './reflection-module.js';

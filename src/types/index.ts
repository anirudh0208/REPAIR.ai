/**
 * REPAIR.ai - Core Type Definitions
 * 
 * This file contains all the core types used throughout the system.
 * These types enforce the contract between layers and ensure type safety.
 */

// =============================================================================
// EVIDENCE & PROVENANCE TYPES
// =============================================================================

/**
 * Source provenance - where did this evidence come from?
 */
export interface EvidenceSource {
    type: 'log' | 'stacktrace' | 'exitcode' | 'memory' | 'timing' | 'config';
    file?: string;
    line?: number;
    memoryId?: string;
    timestamp: number;
}

/**
 * A single piece of evidence extracted from failure signals
 */
export interface Evidence {
    id: string;
    source: EvidenceSource;
    content: string;
    category: FailureCategory;
    confidence: number; // How confident are we in this extraction (0-1)
    extractedAt: number;
}

/**
 * Categories of failures (deterministic classification)
 */
export type FailureCategory =
    | 'dependency_conflict'
    | 'dependency_missing'
    | 'compilation_error'
    | 'type_error'
    | 'test_assertion'
    | 'test_timeout'
    | 'test_flaky'
    | 'runtime_error'
    | 'environment_issue'
    | 'race_condition'
    | 'resource_exhaustion'
    | 'network_error'
    | 'permission_denied'
    | 'unknown';

// =============================================================================
// HYPOTHESIS TYPES
// =============================================================================

/**
 * Status of a hypothesis in the tournament
 */
export type HypothesisStatus =
    | 'active'      // Still in competition
    | 'testing'     // Currently being tested
    | 'confirmed'   // Proven correct
    | 'rejected'    // Eliminated
    | 'pending';    // Awaiting evaluation

/**
 * A single confidence history point
 */
export interface ConfidencePoint {
    timestamp: number;
    value: number;
    reason: string;
    evidenceIds: string[];
}

/**
 * A hypothesis about what caused the failure
 */
export interface Hypothesis {
    id: string;
    description: string;
    confidence: number;
    status: HypothesisStatus;
    category: FailureCategory;
    supportingEvidence: Evidence[];
    contradictingEvidence: Evidence[];
    rationale: string;
    suggestedFix: string;
    createdAt: number;
    updatedAt: number;
    confidenceHistory: ConfidencePoint[];
    rejectionReason?: string;
    testCount: number;
}

/**
 * Tournament state for visualization
 */
export interface TournamentState {
    round: number;
    hypotheses: Hypothesis[];
    rankings: { id: string; rank: number; trend: 'up' | 'down' | 'stable' }[];
    eliminated: { id: string; reason: string; eliminatedAt: number }[];
    leader: Hypothesis | null;
}

// =============================================================================
// AGENT STATE TYPES
// =============================================================================

/**
 * Reasons for terminating the repair process
 */
export type TerminationReason =
    | 'success'
    | 'max_attempts_exceeded'
    | 'no_viable_hypotheses'
    | 'human_intervention_requested'
    | 'safety_violation'
    | 'timeout'
    | 'user_cancelled';

/**
 * The complete agent state at any point in time
 */
export interface AgentState {
    id: string;
    timestamp: number;
    attemptNumber: number;
    maxAttempts: number;
    currentGoal: string;
    activeHypotheses: Hypothesis[];
    rejectedHypotheses: Hypothesis[];
    currentAction: Action | null;
    lastActionOutcome: ActionOutcome | null;
    tournamentState: TournamentState;
    terminationReason: TerminationReason | null;
    isComplete: boolean;
}

/**
 * A snapshot of agent state for time-travel
 */
export interface StateSnapshot {
    id: string;
    timestamp: number;
    state: AgentState;
    eventType: 'repair:started' | 'hypothesis_generated' | 'hypothesis_updated' | 'action_executed' | 'reflection_complete' | 'adversarial_injection' | 'hypotheses_cleared' | 're_observation';
    eventDescription: string;
}

// =============================================================================
// ACTION & EXECUTION TYPES
// =============================================================================

/**
 * Types of actions the agent can take
 */
export type ActionType =
    | 'modify_file'
    | 'modify_source'
    | 'modify_dependency'
    | 'modify_config'
    | 'run_command'
    | 'add_test'
    | 'skip_test';

/**
 * A planned action to test a hypothesis
 */
export interface Action {
    id: string;
    hypothesisId: string;
    type: ActionType;
    description: string;
    changes: FileChange[];
    commands: string[];
    isReversible: boolean;
    blastRadius: 'minimal' | 'localized' | 'broad';
    riskLevel: 'low' | 'medium' | 'high';
    createdAt: number;
}

/**
 * A single file change
 */
export interface FileChange {
    file: string;
    before: string;
    after: string;
    explanation: string; // Semantic explanation of why this change
    evidenceIds: string[]; // What evidence supports this change
}

/**
 * Semantic diff for UI display
 */
export interface SemanticDiff {
    file: string;
    hunks: {
        lineRange: [number, number];
        before: string;
        after: string;
        explanation: string;
        supportingEvidence: Evidence[];
        confidence: number;
    }[];
}

/**
 * Result of executing an action
 */
export type ActionOutcomeType =
    | 'success'
    | 'partial_success'
    | 'same_failure'
    | 'new_failure'
    | 'flaky'
    | 'timeout'
    | 'error';

export interface ActionOutcome {
    actionId: string;
    hypothesisId: string;
    type: ActionOutcomeType;
    exitCode: number;
    stdout: string;
    stderr: string;
    durationMs: number;
    newEvidence: Evidence[];
    timestamp: number;
}

// =============================================================================
// MEMORY TYPES
// =============================================================================

/**
 * A memory entry for learning
 */
export interface MemoryEntry {
    id: string;
    hypothesisSnapshot: Hypothesis;
    contextHash: string; // For similarity matching
    action: Action;
    outcome: ActionOutcomeType;
    confidenceBefore: number;
    confidenceAfter: number;
    evidenceIds: string[];
    successfulFix?: string;
    timestamp: number;
}

// =============================================================================
// OBSERVATION LAYER TYPES
// =============================================================================

/**
 * Raw failure signal input
 */
export interface FailureSignal {
    projectPath?: string;
    buildLog?: string;
    testOutput?: string;
    exitCode: number;
    command?: string;
    cwd?: string;
    environment?: Record<string, string>;
    timestamp?: number;
}

/**
 * Structured evidence output from observation layer
 */
export interface StructuredEvidence {
    failureSummary: string;
    failureCategories: { category: FailureCategory; confidence: number }[];
    evidence: Evidence[];
    classification: {
        primary: FailureCategory;
        secondary: FailureCategory[];
        confidence: number;
    };
    confidenceBounds: {
        overall: number;
        minConfidence: number;
        maxConfidence: number;
        isDeterministic: boolean;
        flakinessProbability: number;
    };
    timestamp: number;
}

// =============================================================================
// ADVERSARIAL TYPES
// =============================================================================

/**
 * Types of adversarial injections
 */
export type AdversarialEventType =
    | 'inject_error'
    | 'corrupt_file'
    | 'flaky_test'
    | 'new_failure'
    | 'dependency_break'
    | 'timeout_spike';

/**
 * An adversarial event injected by judges
 */
export interface AdversarialEvent {
    id: string;
    type: AdversarialEventType;
    description: string;
    payload: Record<string, unknown>;
    timestamp: number;
    injectedBy: 'judge' | 'demo' | 'test';
}

// =============================================================================
// UI & WEBSOCKET TYPES
// =============================================================================

/**
 * WebSocket message types
 */
export type WSMessageType =
    | 'state_update'
    | 'hypothesis_update'
    | 'action_start'
    | 'action_complete'
    | 'evidence_added'
    | 'tournament_update'
    | 'timeline_update'
    | 'adversarial_inject'
    | 'reflection_update'
    | 'error';

export interface WSMessage {
    type: WSMessageType;
    payload: unknown;
    timestamp: number;
}

// =============================================================================
// SAFETY TYPES
// =============================================================================

/**
 * Safety configuration
 */
export interface SafetyConfig {
    maxAttempts: number;
    maxHypotheses: number;
    sandboxTimeoutMs: number;
    enableDestructiveActions: boolean;
    whitelistedPaths: string[];
    whitelistedCommands: string[];
    humanApprovalRequired: boolean;
}

/**
 * Safety violation
 */
export interface SafetyViolation {
    type: 'path_violation' | 'command_violation' | 'rate_limit' | 'blast_radius' | 'loop_detected';
    description: string;
    attemptedAction: Action;
    timestamp: number;
}

// =============================================================================
// LLM TYPES
// =============================================================================

/**
 * LLM provider configuration
 */
export type LLMProvider = 'gemini' | 'groq' | 'ollama';

export interface LLMConfig {
    provider: LLMProvider;
    apiKey: string;
    model?: string;
    temperature?: number;
    maxTokens?: number;
}

export interface LLMResponse {
    content: string;
    tokensUsed: number;
    provider: LLMProvider;
    latencyMs: number;
}

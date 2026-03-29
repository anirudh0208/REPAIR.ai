/**
 * REPAIR.ai - Evidence Tracker
 * 
 * Tracks provenance of all evidence.
 * Every belief must be traceable to its source.
 */

import { v4 as uuid } from 'uuid';
import { Evidence, EvidenceSource, FailureCategory } from '../types/index.js';
import { eventBus } from '../event-bus.js';

interface ProvenanceLink {
    evidenceId: string;
    derivedFrom?: string[]; // IDs of evidence this was derived from
    usedBy: string[]; // IDs of hypotheses using this evidence
    createdAt: number;
}

export class EvidenceTracker {
    private evidence: Map<string, Evidence> = new Map();
    private provenance: Map<string, ProvenanceLink> = new Map();

    /**
     * Add new evidence with provenance tracking
     */
    add(evidence: Evidence): void {
        this.evidence.set(evidence.id, evidence);
        this.provenance.set(evidence.id, {
            evidenceId: evidence.id,
            usedBy: [],
            createdAt: Date.now(),
        });

        eventBus.emit('evidence:added', evidence);
    }

    /**
     * Add multiple pieces of evidence
     */
    addAll(evidenceList: Evidence[]): void {
        for (const e of evidenceList) {
            this.add(e);
        }
    }

    /**
     * Create derived evidence from existing evidence
     */
    derive(
        from: string[],
        content: string,
        category: FailureCategory,
        confidence: number
    ): Evidence {
        const sources = from
            .map(id => this.evidence.get(id))
            .filter((e): e is Evidence => e !== undefined);

        const newEvidence: Evidence = {
            id: uuid(),
            source: {
                type: 'log', // Derived evidence
                timestamp: Date.now(),
            },
            content,
            category,
            confidence,
            extractedAt: Date.now(),
        };

        this.evidence.set(newEvidence.id, newEvidence);
        this.provenance.set(newEvidence.id, {
            evidenceId: newEvidence.id,
            derivedFrom: from,
            usedBy: [],
            createdAt: Date.now(),
        });

        return newEvidence;
    }

    /**
     * Mark evidence as used by a hypothesis
     */
    markUsedBy(evidenceId: string, hypothesisId: string): void {
        const link = this.provenance.get(evidenceId);
        if (link && !link.usedBy.includes(hypothesisId)) {
            link.usedBy.push(hypothesisId);
        }
    }

    /**
     * Get evidence by ID
     */
    get(id: string): Evidence | undefined {
        return this.evidence.get(id);
    }

    /**
     * Get all evidence
     */
    getAll(): Evidence[] {
        return Array.from(this.evidence.values());
    }

    /**
     * Get evidence by category
     */
    getByCategory(category: FailureCategory): Evidence[] {
        return Array.from(this.evidence.values()).filter(e => e.category === category);
    }

    /**
     * Get provenance chain for evidence
     */
    getProvenance(evidenceId: string): {
        evidence: Evidence;
        sources: Evidence[];
        usedByHypotheses: string[];
    } | undefined {
        const evidence = this.evidence.get(evidenceId);
        const link = this.provenance.get(evidenceId);

        if (!evidence || !link) return undefined;

        const sources = (link.derivedFrom || [])
            .map(id => this.evidence.get(id))
            .filter((e): e is Evidence => e !== undefined);

        return {
            evidence,
            sources,
            usedByHypotheses: link.usedBy,
        };
    }

    /**
     * Get formatted provenance for UI display
     */
    formatProvenance(evidenceId: string): string {
        const evidence = this.evidence.get(evidenceId);
        if (!evidence) return 'Unknown evidence';

        const { source } = evidence;
        const parts: string[] = [];

        if (source.file) {
            parts.push(`📄 ${source.file}`);
            if (source.line) {
                parts.push(`:${source.line}`);
            }
        }

        if (source.memoryId) {
            parts.push(`🧠 Memory #${source.memoryId}`);
        }

        if (parts.length === 0) {
            parts.push(`${source.type} source`);
        }

        return parts.join('');
    }

    /**
     * Get all evidence with source file/line information
     */
    getWithSourceInfo(): { evidence: Evidence; formatted: string }[] {
        return Array.from(this.evidence.values()).map(e => ({
            evidence: e,
            formatted: this.formatProvenance(e.id),
        }));
    }

    /**
     * Find evidence by source file
     */
    findBySource(file: string): Evidence[] {
        return Array.from(this.evidence.values())
            .filter(e => e.source.file === file);
    }

    /**
     * Find evidence by source line range
     */
    findByLineRange(file: string, startLine: number, endLine: number): Evidence[] {
        return Array.from(this.evidence.values())
            .filter(e =>
                e.source.file === file &&
                e.source.line !== undefined &&
                e.source.line >= startLine &&
                e.source.line <= endLine
            );
    }

    /**
     * Get summary statistics
     */
    getSummary(): {
        totalCount: number;
        byCategory: Record<string, number>;
        bySourceType: Record<string, number>;
        averageConfidence: number;
    } {
        const allEvidence = Array.from(this.evidence.values());

        const byCategory: Record<string, number> = {};
        const bySourceType: Record<string, number> = {};

        for (const e of allEvidence) {
            byCategory[e.category] = (byCategory[e.category] || 0) + 1;
            bySourceType[e.source.type] = (bySourceType[e.source.type] || 0) + 1;
        }

        const totalConfidence = allEvidence.reduce((sum, e) => sum + e.confidence, 0);

        return {
            totalCount: allEvidence.length,
            byCategory,
            bySourceType,
            averageConfidence: allEvidence.length > 0 ? totalConfidence / allEvidence.length : 0,
        };
    }

    /**
     * Clear all evidence
     */
    clear(): void {
        this.evidence.clear();
        this.provenance.clear();
    }
}

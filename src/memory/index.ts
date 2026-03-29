/**
 * REPAIR.ai - Memory Store
 * 
 * SQLite-backed learning substrate using sql.js (pure JS).
 * Enables learning from past attempts without retraining.
 */

import initSqlJs, { Database } from 'sql.js';
import * as fs from 'fs';
import { v4 as uuid } from 'uuid';
import {
    Hypothesis,
    Action,
    ActionOutcome,
    MemoryEntry,
    Evidence,
    FailureCategory,
} from '../types/index.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_entries (
  id TEXT PRIMARY KEY,
  hypothesis_json TEXT NOT NULL,
  context_hash TEXT NOT NULL,
  action_json TEXT NOT NULL,
  outcome TEXT NOT NULL,
  confidence_before REAL NOT NULL,
  confidence_after REAL NOT NULL,
  evidence_ids TEXT NOT NULL,
  successful_fix TEXT,
  timestamp INTEGER NOT NULL,
  category TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_hash ON memory_entries(context_hash);
CREATE INDEX IF NOT EXISTS idx_category ON memory_entries(category);
CREATE INDEX IF NOT EXISTS idx_outcome ON memory_entries(outcome);
CREATE INDEX IF NOT EXISTS idx_timestamp ON memory_entries(timestamp);
`;

export class MemoryStore {
    private db: Database | null = null;
    private dbPath: string;
    private initialized: boolean = false;
    private initPromise: Promise<void>;

    constructor(dbPath: string = ':memory:') {
        this.dbPath = dbPath;
        this.initPromise = this.initialize();
    }

    /**
     * Initialize the database
     */
    private async initialize(): Promise<void> {
        const SQL = await initSqlJs();

        // Load existing database or create new one
        if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
            const buffer = fs.readFileSync(this.dbPath);
            this.db = new SQL.Database(buffer);
        } else {
            this.db = new SQL.Database();
        }

        // Create schema
        this.db.run(SCHEMA);
        this.initialized = true;
    }

    /**
     * Ensure database is ready
     */
    private async ensureReady(): Promise<Database> {
        if (!this.initialized) {
            await this.initPromise;
        }
        if (!this.db) {
            throw new Error('Database not initialized');
        }
        return this.db;
    }

    /**
     * Store a memory entry
     */
    async store(entry: {
        hypothesis: Hypothesis;
        action: Action | null;
        outcome: ActionOutcome;
        evidenceIds: string[];
        successfulFix?: string;
    }): Promise<MemoryEntry> {
        const db = await this.ensureReady();

        const memoryEntry: MemoryEntry = {
            id: uuid(),
            hypothesisSnapshot: { ...entry.hypothesis },
            contextHash: this.hashContext(entry.hypothesis, entry.action),
            action: entry.action || {
                id: '',
                type: 'run_command',
                hypothesisId: '',
                description: 'No action',
                changes: [],
                commands: [],
                isReversible: true,
                blastRadius: 'minimal',
                riskLevel: 'low',
                createdAt: Date.now()
            },
            outcome: entry.outcome.type,
            confidenceBefore: entry.hypothesis.confidence,
            confidenceAfter: entry.hypothesis.confidence,
            evidenceIds: entry.evidenceIds,
            successfulFix: entry.successfulFix,
            timestamp: Date.now(),
        };

        db.run(`
      INSERT INTO memory_entries 
      (id, hypothesis_json, context_hash, action_json, outcome, 
       confidence_before, confidence_after, evidence_ids, successful_fix, 
       timestamp, category)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
            memoryEntry.id,
            JSON.stringify(memoryEntry.hypothesisSnapshot),
            memoryEntry.contextHash,
            JSON.stringify(memoryEntry.action),
            memoryEntry.outcome,
            memoryEntry.confidenceBefore,
            memoryEntry.confidenceAfter,
            JSON.stringify(memoryEntry.evidenceIds),
            memoryEntry.successfulFix || null,
            memoryEntry.timestamp,
            entry.hypothesis.category
        ]);

        this.persist();
        return memoryEntry;
    }

    /**
     * Find similar past attempts
     */
    async findSimilar(hypothesis: Hypothesis, limit: number = 5): Promise<MemoryEntry[]> {
        const db = await this.ensureReady();

        const stmt = db.prepare(`
      SELECT * FROM memory_entries 
      WHERE category = ?
      ORDER BY timestamp DESC
      LIMIT ?
    `);
        stmt.bind([hypothesis.category, limit * 2]);

        const rows: Record<string, unknown>[] = [];
        while (stmt.step()) {
            rows.push(stmt.getAsObject());
        }
        stmt.free();

        const entries = rows.map(row => this.parseRow(row));

        return entries
            .map(entry => ({
                entry,
                similarity: this.calculateSimilarity(hypothesis, entry.hypothesisSnapshot),
            }))
            .filter(r => r.similarity > 0.5)
            .sort((a, b) => b.similarity - a.similarity)
            .slice(0, limit)
            .map(r => r.entry);
    }

    /**
     * Find successful fixes for similar issues
     */
    async findSuccessfulFixes(category: FailureCategory, limit: number = 3): Promise<MemoryEntry[]> {
        const db = await this.ensureReady();

        const stmt = db.prepare(`
      SELECT * FROM memory_entries 
      WHERE category = ? AND outcome = 'success'
      ORDER BY timestamp DESC
      LIMIT ?
    `);
        stmt.bind([category, limit]);

        const rows: Record<string, unknown>[] = [];
        while (stmt.step()) {
            rows.push(stmt.getAsObject());
        }
        stmt.free();

        return rows.map(row => this.parseRow(row));
    }

    /**
     * Get learning statistics
     */
    async getStats(): Promise<{
        totalEntries: number;
        successRate: number;
        byCategory: Record<string, { total: number; successful: number }>;
        recentTrend: 'improving' | 'stable' | 'declining';
    }> {
        const db = await this.ensureReady();

        const totalResult = db.exec('SELECT COUNT(*) as count FROM memory_entries');
        const total = totalResult[0]?.values[0]?.[0] as number || 0;

        const successResult = db.exec("SELECT COUNT(*) as count FROM memory_entries WHERE outcome = 'success'");
        const successful = successResult[0]?.values[0]?.[0] as number || 0;

        // By category
        const categoryResult = db.exec(`
      SELECT category, 
             COUNT(*) as total,
             SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as successful
      FROM memory_entries
      GROUP BY category
    `);

        const byCategory: Record<string, { total: number; successful: number }> = {};
        if (categoryResult[0]) {
            for (const row of categoryResult[0].values) {
                byCategory[row[0] as string] = {
                    total: row[1] as number,
                    successful: row[2] as number
                };
            }
        }

        // Recent trend
        const recentResult = db.exec(`
      SELECT outcome FROM memory_entries
      ORDER BY timestamp DESC
      LIMIT 10
    `);

        const recentOutcomes = recentResult[0]?.values?.map((r: unknown[]) => r[0]) || [];
        const recentSuccesses = recentOutcomes.filter((r: unknown) => r === 'success').length;
        const recentRate = recentOutcomes.length > 0 ? recentSuccesses / recentOutcomes.length : 0;
        const overallRate = total > 0 ? successful / total : 0;

        let recentTrend: 'improving' | 'stable' | 'declining' = 'stable';
        if (recentRate > overallRate + 0.1) recentTrend = 'improving';
        else if (recentRate < overallRate - 0.1) recentTrend = 'declining';

        return {
            totalEntries: total,
            successRate: total > 0 ? successful / total : 0,
            byCategory,
            recentTrend,
        };
    }

    /**
     * Hash context for similarity matching
     */
    private hashContext(hypothesis: Hypothesis, action: Action | null): string {
        const key = [
            hypothesis?.category || 'unknown',
            hypothesis?.description?.slice(0, 100) || '',
            action?.type || 'unknown',
        ].join('::');

        let hash = 0;
        for (let i = 0; i < key.length; i++) {
            const char = key.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash.toString(16);
    }

    /**
     * Calculate similarity between hypotheses
     */
    private calculateSimilarity(h1: Hypothesis, h2: Hypothesis): number {
        if (h1.category !== h2.category) return 0;

        const words1 = new Set(h1.description.toLowerCase().split(/\s+/).filter(w => w.length > 3));
        const words2 = new Set(h2.description.toLowerCase().split(/\s+/).filter(w => w.length > 3));

        const intersection = [...words1].filter(w => words2.has(w)).length;
        const union = new Set([...words1, ...words2]).size;

        const keywordSimilarity = union > 0 ? intersection / union : 0;

        return 0.4 + (keywordSimilarity * 0.6);
    }

    /**
     * Parse database row to MemoryEntry
     */
    private parseRow(row: Record<string, unknown>): MemoryEntry {
        return {
            id: row.id as string,
            hypothesisSnapshot: JSON.parse(row.hypothesis_json as string),
            contextHash: row.context_hash as string,
            action: JSON.parse(row.action_json as string),
            outcome: row.outcome as MemoryEntry['outcome'],
            confidenceBefore: row.confidence_before as number,
            confidenceAfter: row.confidence_after as number,
            evidenceIds: JSON.parse(row.evidence_ids as string),
            successfulFix: row.successful_fix as string | undefined,
            timestamp: row.timestamp as number,
        };
    }

    /**
     * Persist database to disk
     */
    private persist(): void {
        if (this.dbPath !== ':memory:' && this.db) {
            const data = this.db.export();
            const buffer = Buffer.from(data);
            fs.writeFileSync(this.dbPath, buffer);
        }
    }

    /**
     * Clear all memory
     */
    async clear(): Promise<void> {
        const db = await this.ensureReady();
        db.run('DELETE FROM memory_entries');
        this.persist();
    }

    /**
     * Close database connection
     */
    close(): void {
        this.persist();
        if (this.db) {
            this.db.close();
            this.db = null;
        }
    }
}

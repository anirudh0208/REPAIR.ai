/**
 * REPAIR.ai - Transparency UI Server
 * 
 * Express server serving the transparency dashboard.
 */

import express from 'express';
import { createServer } from 'http';
import * as path from 'path';
import { TransparencyWSServer } from './ws-server.js';
import { MCPRuntime } from '../mcp/index.js';
import { MemoryStore } from '../memory/index.js';
import { eventBus } from '../event-bus.js';

export function createTransparencyServer(
  port: number = 3000,
  runtime?: MCPRuntime,
  memory?: MemoryStore
): {
  app: express.Express;
  server: ReturnType<typeof createServer>;
  wsServer: TransparencyWSServer;
} {
  const app = express();
  const server = createServer(app);
  const wsServer = new TransparencyWSServer(server);

  // Serve static files
  app.use(express.static(path.join(import.meta.dirname || __dirname, 'public')));
  app.use(express.json());

  // API Routes for transparency UI

  // Get current agent state
  app.get('/api/state', (req, res) => {
    if (runtime) {
      res.json(runtime.getStateManager().getState());
    } else {
      res.json({ error: 'Runtime not available' });
    }
  });

  // Get state history (for time-travel)
  app.get('/api/state/history', (req, res) => {
    if (runtime) {
      res.json(runtime.getStateManager().getHistory());
    } else {
      res.json([]);
    }
  });

  // Get tournament visualization
  app.get('/api/tournament', (req, res) => {
    if (runtime) {
      const state = runtime.getStateManager().getTournamentState();
      res.json(state);
    } else {
      res.json({ round: 0, hypotheses: [], rankings: [], eliminated: [], leader: null });
    }
  });

  // Get confidence evolution for a hypothesis
  app.get('/api/hypothesis/:id/confidence', (req, res) => {
    if (runtime) {
      const evolution = runtime.getStateManager().getConfidenceEvolution(req.params.id);
      res.json(evolution);
    } else {
      res.json([]);
    }
  });

  // Get timeline data
  app.get('/api/timeline', (req, res) => {
    if (runtime) {
      res.json(runtime.getStateManager().getTimelineData());
    } else {
      res.json([]);
    }
  });

  // Get memory stats
  app.get('/api/memory/stats', (req, res) => {
    if (memory) {
      res.json(memory.getStats());
    } else {
      res.json({ totalEntries: 0, successRate: 0, byCategory: {}, recentTrend: 'stable' });
    }
  });

  // Get event bus history
  app.get('/api/events', (req, res) => {
    res.json(eventBus.getHistory());
  });

  // Adversarial injection endpoint
  app.post('/api/adversarial/inject', (req, res) => {
    if (runtime) {
      const { type, description, payload } = req.body;
      runtime.getAdversarialHandler().inject(type, description, payload, 'judge')
        .then(event => res.json({ success: true, event }))
        .catch(err => res.status(400).json({ error: err.message }));
    } else {
      res.status(503).json({ error: 'Runtime not available' });
    }
  });

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      clients: wsServer.getClientCount(),
      timestamp: Date.now(),
    });
  });

  // Serve the main UI
  app.get('/', (req, res) => {
    res.send(generateUIHTML());
  });

  return { app, server, wsServer };
}

/**
 * Generate the main UI HTML
 */
function generateUIHTML(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>REPAIR.ai - Transparency Dashboard</title>
  <style>
    :root {
      --bg-dark: #0f0f1a;
      --bg-card: #1a1a2e;
      --bg-card-hover: #252545;
      --accent-primary: #6366f1;
      --accent-secondary: #22d3ee;
      --accent-success: #10b981;
      --accent-warning: #f59e0b;
      --accent-error: #ef4444;
      --text-primary: #f8fafc;
      --text-secondary: #94a3b8;
      --border-color: #333355;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--bg-dark);
      color: var(--text-primary);
      min-height: 100vh;
      overflow-x: hidden;
    }

    .dashboard {
      display: grid;
      grid-template-columns: 280px 1fr 320px;
      grid-template-rows: 60px 1fr;
      height: 100vh;
      gap: 1px;
      background: var(--border-color);
    }

    /* Header */
    .header {
      grid-column: 1 / -1;
      background: linear-gradient(135deg, var(--bg-card) 0%, #1e1e38 100%);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 24px;
      border-bottom: 1px solid var(--border-color);
    }

    .logo {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .logo h1 {
      font-size: 24px;
      font-weight: 700;
      background: linear-gradient(90deg, var(--accent-primary), var(--accent-secondary));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .status-badge {
      padding: 6px 12px;
      border-radius: 20px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .status-badge.running {
      background: rgba(34, 211, 238, 0.2);
      color: var(--accent-secondary);
      animation: pulse 2s infinite;
    }

    .status-badge.success {
      background: rgba(16, 185, 129, 0.2);
      color: var(--accent-success);
    }

    .status-badge.idle {
      background: rgba(148, 163, 184, 0.2);
      color: var(--text-secondary);
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.6; }
    }

    /* Sidebar - Tournament View */
    .sidebar-left {
      background: var(--bg-card);
      padding: 16px;
      overflow-y: auto;
    }

    .panel-title {
      font-size: 14px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text-secondary);
      margin-bottom: 16px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .hypothesis-card {
      background: var(--bg-dark);
      border-radius: 12px;
      padding: 14px;
      margin-bottom: 12px;
      border: 1px solid transparent;
      transition: all 0.3s ease;
      cursor: pointer;
    }

    .hypothesis-card:hover {
      border-color: var(--accent-primary);
      transform: translateX(4px);
    }

    .hypothesis-card.leader {
      border-color: var(--accent-success);
      box-shadow: 0 0 20px rgba(16, 185, 129, 0.15);
    }

    .hypothesis-card.eliminated {
      opacity: 0.5;
      border-color: var(--accent-error);
    }

    .hypothesis-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }

    .hypothesis-rank {
      font-size: 20px;
      font-weight: 700;
    }

    .hypothesis-trend {
      font-size: 16px;
    }

    .hypothesis-description {
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.4;
      margin-bottom: 10px;
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }

    .confidence-bar {
      height: 6px;
      background: #2a2a4a;
      border-radius: 3px;
      overflow: hidden;
    }

    .confidence-fill {
      height: 100%;
      border-radius: 3px;
      transition: width 0.5s ease;
    }

    .confidence-fill.high { background: var(--accent-success); }
    .confidence-fill.medium { background: var(--accent-warning); }
    .confidence-fill.low { background: var(--accent-error); }

    .confidence-label {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 4px;
    }

    /* Main content */
    .main-content {
      background: var(--bg-dark);
      padding: 20px;
      overflow-y: auto;
    }

    .event-timeline {
      position: relative;
    }

    .event-item {
      display: flex;
      gap: 16px;
      padding: 16px;
      background: var(--bg-card);
      border-radius: 12px;
      margin-bottom: 12px;
      animation: slideIn 0.3s ease;
    }

    @keyframes slideIn {
      from {
        opacity: 0;
        transform: translateY(-10px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .event-icon {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      flex-shrink: 0;
    }

    .event-icon.hypothesis { background: rgba(99, 102, 241, 0.2); }
    .event-icon.action { background: rgba(34, 211, 238, 0.2); }
    .event-icon.success { background: rgba(16, 185, 129, 0.2); }
    .event-icon.failure { background: rgba(239, 68, 68, 0.2); }
    .event-icon.warning { background: rgba(245, 158, 11, 0.2); }
    .event-icon.adversarial { background: rgba(220, 38, 127, 0.2); }

    .event-content {
      flex: 1;
    }

    .event-title {
      font-weight: 600;
      margin-bottom: 4px;
    }

    .event-description {
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.5;
    }

    .event-time {
      font-size: 11px;
      color: var(--text-secondary);
    }

    /* Right sidebar - Controls & Stats */
    .sidebar-right {
      background: var(--bg-card);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 20px;
      overflow-y: auto;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .stat-card {
      background: var(--bg-dark);
      padding: 14px;
      border-radius: 10px;
      text-align: center;
    }

    .stat-value {
      font-size: 28px;
      font-weight: 700;
      background: linear-gradient(90deg, var(--accent-primary), var(--accent-secondary));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .stat-label {
      font-size: 11px;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-top: 4px;
    }

    /* Adversarial Panel */
    .adversarial-panel {
      background: linear-gradient(135deg, rgba(220, 38, 127, 0.1), rgba(99, 102, 241, 0.1));
      border: 1px solid rgba(220, 38, 127, 0.3);
      border-radius: 12px;
      padding: 16px;
    }

    .adversarial-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      margin-bottom: 12px;
    }

    .inject-button {
      width: 100%;
      padding: 12px;
      border: none;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
      margin-bottom: 8px;
    }

    .inject-button.primary {
      background: linear-gradient(135deg, var(--accent-primary), #8b5cf6);
      color: white;
    }

    .inject-button.primary:hover {
      transform: scale(1.02);
      box-shadow: 0 4px 15px rgba(99, 102, 241, 0.4);
    }

    .inject-button.secondary {
      background: var(--bg-dark);
      color: var(--text-secondary);
      border: 1px solid var(--border-color);
    }

    .inject-button.secondary:hover {
      border-color: var(--accent-secondary);
      color: var(--accent-secondary);
    }

    /* Time Travel */
    .time-travel-panel {
      background: var(--bg-dark);
      border-radius: 12px;
      padding: 16px;
    }

    .time-slider {
      width: 100%;
      margin: 12px 0;
    }

    input[type="range"] {
      -webkit-appearance: none;
      width: 100%;
      height: 6px;
      background: var(--bg-card);
      border-radius: 3px;
      outline: none;
    }

    input[type="range"]::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 16px;
      height: 16px;
      background: var(--accent-primary);
      border-radius: 50%;
      cursor: pointer;
    }

    /* Connection status */
    .connection-status {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
    }

    .connection-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      animation: pulse 2s infinite;
    }

    .connection-dot.connected { background: var(--accent-success); }
    .connection-dot.disconnected { background: var(--accent-error); }

    /* Empty state */
    .empty-state {
      text-align: center;
      padding: 40px;
      color: var(--text-secondary);
    }

    .empty-state-icon {
      font-size: 48px;
      margin-bottom: 16px;
    }

    /* Success Celebration Modal */
    .success-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.85);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      opacity: 0;
      visibility: hidden;
      transition: all 0.4s ease;
    }

    .success-modal-overlay.show {
      opacity: 1;
      visibility: visible;
    }

    .success-modal {
      background: linear-gradient(145deg, #1a1a2e, #252545);
      border-radius: 24px;
      padding: 48px 64px;
      text-align: center;
      max-width: 500px;
      transform: scale(0.8) translateY(20px);
      transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
      box-shadow: 0 25px 80px rgba(16, 185, 129, 0.3),
                  0 0 0 1px rgba(16, 185, 129, 0.2);
    }

    .success-modal-overlay.show .success-modal {
      transform: scale(1) translateY(0);
    }

    .success-icon {
      font-size: 80px;
      margin-bottom: 24px;
      animation: bounce 0.6s ease infinite alternate;
    }

    @keyframes bounce {
      from { transform: translateY(0); }
      to { transform: translateY(-10px); }
    }

    .success-title {
      font-size: 32px;
      font-weight: 700;
      margin-bottom: 8px;
      background: linear-gradient(135deg, #10b981, #22d3ee);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }

    .success-subtitle {
      font-size: 18px;
      color: var(--text-secondary);
      margin-bottom: 24px;
    }

    .success-fix {
      background: var(--bg-dark);
      border-radius: 12px;
      padding: 16px 24px;
      margin-bottom: 24px;
      border-left: 4px solid var(--accent-success);
    }

    .success-fix-label {
      font-size: 12px;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 1px;
      margin-bottom: 8px;
    }

    .success-fix-text {
      font-size: 16px;
      color: var(--text-primary);
      font-weight: 500;
    }

    .success-stats {
      display: flex;
      justify-content: center;
      gap: 32px;
      margin-bottom: 32px;
    }

    .success-stat {
      text-align: center;
    }

    .success-stat-value {
      font-size: 28px;
      font-weight: 700;
      color: var(--accent-success);
    }

    .success-stat-label {
      font-size: 12px;
      color: var(--text-secondary);
      text-transform: uppercase;
    }

    .success-close-btn {
      background: linear-gradient(135deg, var(--accent-success), #22d3ee);
      border: none;
      color: white;
      padding: 14px 48px;
      font-size: 16px;
      font-weight: 600;
      border-radius: 12px;
      cursor: pointer;
      transition: all 0.3s;
    }

    .success-close-btn:hover {
      transform: scale(1.05);
      box-shadow: 0 8px 25px rgba(16, 185, 129, 0.4);
    }

    /* Confetti particles */
    .confetti {
      position: absolute;
      width: 10px;
      height: 10px;
      background: var(--accent-success);
      animation: confetti-fall 3s ease-out forwards;
    }

    @keyframes confetti-fall {
      0% { transform: translateY(-100vh) rotate(0deg); opacity: 1; }
      100% { transform: translateY(100vh) rotate(720deg); opacity: 0; }
    }

    /* Diff Modal Styles */
    .diff-modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.85);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      padding: 20px;
    }

    .diff-modal-overlay.show {
      display: flex;
    }

    .diff-modal {
      background: var(--bg-card);
      border-radius: 16px;
      max-width: 1000px;
      width: 100%;
      max-height: 80vh;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }

    .diff-header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--border-color);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .diff-header h2 {
      font-size: 18px;
      color: var(--text-primary);
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .diff-close-btn {
      background: none;
      border: none;
      color: var(--text-secondary);
      font-size: 24px;
      cursor: pointer;
      padding: 4px 8px;
    }

    .diff-tabs {
      display: flex;
      gap: 8px;
      padding: 12px 24px;
      border-bottom: 1px solid var(--border-color);
      overflow-x: auto;
    }

    .diff-tab {
      padding: 8px 16px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
      color: var(--text-secondary);
      background: var(--bg-dark);
      border: none;
      white-space: nowrap;
    }

    .diff-tab.active {
      background: var(--accent-primary);
      color: white;
    }

    .diff-content {
      flex: 1;
      overflow: auto;
      padding: 0;
    }

    .diff-file {
      margin: 16px;
      background: var(--bg-dark);
      border-radius: 8px;
      overflow: hidden;
    }

    .diff-file-header {
      padding: 12px 16px;
      background: rgba(99, 102, 241, 0.1);
      border-bottom: 1px solid var(--border-color);
      font-weight: 600;
      font-size: 14px;
      color: var(--accent-primary);
    }

    .diff-line {
      display: flex;
      font-family: 'Monaco', 'Menlo', monospace;
      font-size: 12px;
      line-height: 1.5;
    }

    .diff-line-number {
      min-width: 50px;
      padding: 0 12px;
      text-align: right;
      color: var(--text-secondary);
      background: rgba(0, 0, 0, 0.2);
      user-select: none;
    }

    .diff-line-content {
      flex: 1;
      padding: 0 12px;
      white-space: pre-wrap;
      word-break: break-all;
    }

    .diff-line.added {
      background: rgba(16, 185, 129, 0.15);
    }

    .diff-line.added .diff-line-content::before {
      content: '+ ';
      color: var(--accent-success);
    }

    .diff-line.removed {
      background: rgba(239, 68, 68, 0.15);
    }

    .diff-line.removed .diff-line-content::before {
      content: '- ';
      color: var(--accent-danger);
    }

    .diff-line.context {
      background: transparent;
    }

    .diff-explanation {
      padding: 12px 16px;
      background: rgba(34, 211, 238, 0.05);
      color: var(--accent-secondary);
      font-size: 13px;
      border-top: 1px solid var(--border-color);
    }

    .diff-badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      margin-left: 12px;
    }

    .diff-badge.added {
      background: rgba(16, 185, 129, 0.2);
      color: var(--accent-success);
    }

    .diff-badge.modified {
      background: rgba(99, 102, 241, 0.2);
      color: var(--accent-primary);
    }

    /* View Diff Button in Timeline */
    .view-diff-btn {
      display: inline-block;
      padding: 4px 10px;
      background: var(--accent-primary);
      color: white;
      border: none;
      border-radius: 4px;
      font-size: 11px;
      cursor: pointer;
      margin-top: 8px;
    }

    .view-diff-btn:hover {
      background: var(--accent-secondary);
    }
  </style>
</head>
<body>
  <div class="dashboard">
    <header class="header">
      <div class="logo">
        <span style="font-size: 28px;">🔧</span>
        <h1>REPAIR.ai</h1>
      </div>
      <div style="display: flex; align-items: center; gap: 16px;">
        <span class="status-badge idle" id="status">IDLE</span>
        <div class="connection-status">
          <span class="connection-dot disconnected" id="connectionDot"></span>
          <span id="connectionText">Connecting...</span>
        </div>
      </div>
    </header>

    <aside class="sidebar-left">
      <div class="panel-title">
        🏆 Hypothesis Tournament
      </div>
      <div id="tournament-container">
        <div class="empty-state">
          <div class="empty-state-icon">🧠</div>
          <p>Waiting for hypotheses...</p>
        </div>
      </div>
    </aside>

    <main class="main-content">
      <div class="panel-title">
        ⚡ Live Activity
      </div>
      <div class="event-timeline" id="event-timeline">
        <div class="empty-state">
          <div class="empty-state-icon">📡</div>
          <p>Waiting for events...</p>
        </div>
      </div>
    </main>

    <aside class="sidebar-right">
      <div class="panel-title">📊 Stats</div>
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-value" id="stat-attempts">0</div>
          <div class="stat-label">Attempts</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" id="stat-hypotheses">0</div>
          <div class="stat-label">Hypotheses</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" id="stat-confidence">-</div>
          <div class="stat-label">Top Confidence</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" id="stat-round">0</div>
          <div class="stat-label">Round</div>
        </div>
      </div>

      <div class="adversarial-panel">
        <div class="adversarial-title">
          ⚔️ Adversarial Mode
        </div>
        <button class="inject-button primary" onclick="injectFailure('new_failure')">
          🎯 Inject New Error
        </button>
        <button class="inject-button secondary" onclick="injectFailure('flaky_test')">
          🎲 Make Test Flaky
        </button>
        <button class="inject-button secondary" onclick="injectFailure('dependency_break')">
          📦 Break Dependency
        </button>
      </div>

      <div class="time-travel-panel">
        <div class="panel-title" style="margin-bottom: 8px;">⏱️ Time Travel</div>
        <input type="range" class="time-slider" id="time-slider" min="0" max="100" value="100">
        <div style="font-size: 12px; color: var(--text-secondary); text-align: center;">
          <span id="time-label">Now</span>
        </div>
      </div>

      <div class="file-changes-panel" id="fileChangesPanel" style="display: none;">
        <div class="panel-title" style="margin-bottom: 8px;">📝 File Changes</div>
        <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 10px;">
          <span id="fileChangeCount">0</span> file(s) modified
        </div>
        <button class="inject-button primary" onclick="showDiff()" style="width: 100%; background: linear-gradient(135deg, #6366f1, #8b5cf6);">
          📂 View All Diffs
        </button>
      </div>
    </aside>
  </div>

  <!-- Success Celebration Modal -->
  <div class="success-modal-overlay" id="successModal">
    <div id="confetti-container"></div>
    <div class="success-modal">
      <div class="success-icon">🎉</div>
      <h2 class="success-title">Repair Successful!</h2>
      <p class="success-subtitle">REPAIR.ai has autonomously fixed the issue</p>
      
      <div class="success-fix">
        <div class="success-fix-label">What was fixed</div>
        <div class="success-fix-text" id="successFixText">-</div>
      </div>
      
      <div class="success-stats">
        <div class="success-stat">
          <div class="success-stat-value" id="successAttempts">1</div>
          <div class="success-stat-label">Attempts</div>
        </div>
        <div class="success-stat">
          <div class="success-stat-value" id="successConfidence">100%</div>
          <div class="success-stat-label">Confidence</div>
        </div>
        <div class="success-stat">
          <div class="success-stat-value" id="successHypotheses">3</div>
          <div class="success-stat-label">Hypotheses</div>
        </div>
      </div>
      
      <button class="success-close-btn" onclick="closeSuccessModal()">
        ✨ Awesome!
      </button>
    </div>
  </div>

  <!-- Failure Modal -->
  <div class="success-modal-overlay failure-modal" id="failureModal">
    <div class="success-modal" style="border: 2px solid var(--accent-danger); max-width: 600px;">
      <div class="success-icon" style="font-size: 64px;">❌</div>
      <h2 class="success-title" style="color: var(--accent-danger);">Repair Failed</h2>
      <p class="success-subtitle">REPAIR.ai could not fix this issue automatically</p>
      
      <div class="success-fix" style="background: rgba(239, 68, 68, 0.1);">
        <div class="success-fix-label">Termination Reason</div>
        <div class="success-fix-text" id="failureReason">max_attempts_exceeded</div>
      </div>
      
      <div class="success-stats">
        <div class="success-stat">
          <div class="success-stat-value" id="failureAttempts">10</div>
          <div class="success-stat-label">Attempts Made</div>
        </div>
        <div class="success-stat">
          <div class="success-stat-value" id="failureConfidence">70%</div>
          <div class="success-stat-label">Final Confidence</div>
        </div>
      </div>
      
      <div style="margin: 16px 0; text-align: left; background: var(--bg-dark); padding: 16px; border-radius: 8px;">
        <div style="color: var(--accent-warning); font-weight: 600; margin-bottom: 12px;">💡 Debugging Suggestions</div>
        <div id="failureSuggestions" style="color: var(--text-secondary); font-size: 13px; line-height: 1.6;"></div>
      </div>
      
      <div style="text-align: center; padding: 12px; background: rgba(34, 211, 238, 0.1); border-radius: 8px; margin-bottom: 16px;">
        <div style="font-size: 12px; color: var(--accent-secondary);">⏱️ Even failed repairs save ~30-60 min debugging time</div>
      </div>
      
      <button class="success-close-btn" style="background: var(--accent-danger);" onclick="closeFailureModal()">
        Got It
      </button>
    </div>
  </div>

  <!-- Diff Modal -->
  <div class="diff-modal-overlay" id="diffModal">
    <div class="diff-modal">
      <div class="diff-header">
        <h2>📝 File Changes</h2>
        <button class="diff-close-btn" onclick="closeDiffModal()">&times;</button>
      </div>
      <div class="diff-tabs" id="diffTabs">
        <!-- File tabs will be inserted here -->
      </div>
      <div class="diff-content" id="diffContent">
        <!-- Diff content will be inserted here -->
      </div>
    </div>
  </div>

  <script>
    // WebSocket connection
    let ws;
    let events = [];
    let state = null;
    let fileChanges = []; // Store file changes for diff display
    
    function connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(protocol + '//' + window.location.host + '/ws');
      
      ws.onopen = () => {
        document.getElementById('connectionDot').className = 'connection-dot connected';
        document.getElementById('connectionText').textContent = 'Connected';
      };
      
      ws.onclose = () => {
        document.getElementById('connectionDot').className = 'connection-dot disconnected';
        document.getElementById('connectionText').textContent = 'Disconnected';
        setTimeout(connect, 3000);
      };
      
      ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        handleMessage(data);
      };
    }
    
    function handleMessage(data) {
      if (data.type === 'event' || data.type === 'replay') {
        handleEvent(data.event, data.data, data.timestamp);
      }
    }
    
    function handleEvent(eventName, eventData, timestamp) {
      events.push({ event: eventName, data: eventData, timestamp });
      
      // Update UI based on event type
      if (eventName === 'state:updated') {
        state = eventData;
        updateStats();
      }
      
      if (eventName === 'tournament:updated') {
        updateTournament(eventData);
      }
      
      if (eventName === 'repair:started') {
        document.getElementById('status').className = 'status-badge running';
        document.getElementById('status').textContent = 'RUNNING';
      }
      
      if (eventName === 'repair:completed') {
        const badge = document.getElementById('status');
        if (eventData.success) {
          badge.className = 'status-badge success';
          badge.textContent = 'SUCCESS';
          // Show celebration modal!
          showSuccessModal(eventData);
        } else {
          badge.className = 'status-badge idle';
          badge.textContent = 'FAILED';
          badge.style.background = 'rgba(239, 68, 68, 0.2)';
          badge.style.color = '#ef4444';
          // Show failure modal with debugging suggestions!
          showFailureModal(eventData);
        }
      }
      
      // Store file changes for diff display
      if (eventName === 'fileChanges:applied') {
        fileChanges.push({
          actionId: eventData.actionId,
          changes: eventData.changes,
          timestamp: eventData.timestamp
        });
        
        // Show File Changes panel in right sidebar
        const panel = document.getElementById('fileChangesPanel');
        if (panel) {
          panel.style.display = 'block';
        }
        
        // Update file count
        const totalFiles = fileChanges.reduce((sum, fc) => sum + fc.changes.length, 0);
        const countEl = document.getElementById('fileChangeCount');
        if (countEl) {
          countEl.textContent = totalFiles;
        }
        
        console.log('📝 File changes stored:', eventData.changes.length, 'files');
      }
      
      // Add to timeline
      addTimelineEvent(eventName, eventData, timestamp);
    }
    
    function updateStats() {
      if (!state) return;
      
      document.getElementById('stat-attempts').textContent = state.attemptNumber || 0;
      document.getElementById('stat-hypotheses').textContent = state.activeHypotheses?.length || 0;
      
      const leader = state.tournamentState?.leader;
      document.getElementById('stat-confidence').textContent = leader 
        ? Math.round(leader.confidence * 100) + '%' 
        : '-';
      document.getElementById('stat-round').textContent = state.tournamentState?.round || 0;
    }
    
    function updateTournament(tournament) {
      const container = document.getElementById('tournament-container');
      
      if (!tournament.hypotheses || tournament.hypotheses.length === 0) {
        container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🧠</div><p>Waiting for hypotheses...</p></div>';
        return;
      }
      
      const sorted = [...tournament.hypotheses].sort((a, b) => b.confidence - a.confidence);
      
      container.innerHTML = sorted.map((h, i) => {
        const isLeader = tournament.leader && tournament.leader.id === h.id;
        const confidenceClass = h.confidence > 0.7 ? 'high' : h.confidence > 0.4 ? 'medium' : 'low';
        const trend = tournament.rankings?.find(r => r.id === h.id)?.trend || 'stable';
        const trendIcon = trend === 'up' ? '⬆️' : trend === 'down' ? '⬇️' : '➡️';
        
        return '<div class="hypothesis-card ' + (isLeader ? 'leader' : '') + '">' +
          '<div class="hypothesis-header">' +
            '<span class="hypothesis-rank">#' + (i + 1) + '</span>' +
            '<span class="hypothesis-trend">' + trendIcon + '</span>' +
          '</div>' +
          '<div class="hypothesis-description">' + (h.description || 'No description') + '</div>' +
          '<div class="confidence-bar">' +
            '<div class="confidence-fill ' + confidenceClass + '" style="width: ' + (h.confidence * 100) + '%"></div>' +
          '</div>' +
          '<div class="confidence-label">' +
            '<span>' + h.category + '</span>' +
            '<span>' + Math.round(h.confidence * 100) + '%</span>' +
          '</div>' +
        '</div>';
      }).join('');
    }
    
    function addTimelineEvent(eventName, eventData, timestamp) {
      const container = document.getElementById('event-timeline');
      
      // Clear empty state
      if (container.querySelector('.empty-state')) {
        container.innerHTML = '';
      }
      
      // Determine icon and class
      let icon = '📡';
      let iconClass = 'action';
      if (eventName.includes('hypothesis')) { icon = '🧠'; iconClass = 'hypothesis'; }
      if (eventName.includes('success') || eventName.includes('confirmed')) { icon = '✅'; iconClass = 'success'; }
      if (eventName.includes('rejected') || eventName.includes('failure')) { icon = '❌'; iconClass = 'failure'; }
      if (eventName.includes('warning')) { icon = '⚠️'; iconClass = 'warning'; }
      if (eventName.includes('adversarial')) { icon = '⚔️'; iconClass = 'adversarial'; }
      if (eventName.includes('action')) { icon = '⚡'; iconClass = 'action'; }
      if (eventName === 'fileChanges:applied') { icon = '📝'; iconClass = 'success'; }
      
      let description = typeof eventData === 'object' 
        ? (eventData.description || eventData.reason || JSON.stringify(eventData).slice(0, 100))
        : String(eventData);
      
      // Special handling for file changes - add View Diff button
      let extraContent = '';
      if (eventName === 'fileChanges:applied' && eventData.changes) {
        description = eventData.changes.length + ' file(s) modified';
        extraContent = '<button class="view-diff-btn" onclick="showDiff()">📂 View Diff</button>';
      }
      
      const time = new Date(timestamp).toLocaleTimeString();
      
      const eventHTML = '<div class="event-item">' +
        '<div class="event-icon ' + iconClass + '">' + icon + '</div>' +
        '<div class="event-content">' +
          '<div class="event-title">' + eventName.replace(':', ' → ').replace(/_/g, ' ') + '</div>' +
          '<div class="event-description">' + description + '</div>' +
          extraContent +
        '</div>' +
        '<div class="event-time">' + time + '</div>' +
      '</div>';
      
      container.insertAdjacentHTML('afterbegin', eventHTML);
      
      // Keep max 50 events
      while (container.children.length > 50) {
        container.lastChild.remove();
      }
    }
    
    function injectFailure(type) {
      console.log('injectFailure called with type:', type);
      // Use WebSocket instead of REST API - the WebSocket path correctly 
      // modifies files before triggering the re-repair callback
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'inject-adversarial',
          payload: {
            type: type,
            description: 'Injected ' + type.replace(/_/g, ' ')
          }
        }));
        console.log('Injected via WebSocket:', type);
        // Visual feedback
        const btn = event.target;
        btn.style.backgroundColor = '#22c55e';
        btn.textContent = '✓ Sent!';
        setTimeout(() => location.reload(), 500);
      } else {
        console.error('WebSocket not connected, readyState:', ws ? ws.readyState : 'ws is null');
        alert('Not connected to server. Please refresh the page.');
      }
    }
    
    // Time travel slider - with full state replay
    let isTimeTraveling = false;
    let savedState = null;
    let savedTournament = null;
    
    document.getElementById('time-slider').addEventListener('input', async function(e) {
      const value = parseInt(e.target.value);
      
      if (value === 100) {
        // Return to live mode
        document.getElementById('time-label').textContent = 'LIVE 🔴';
        document.getElementById('time-label').style.color = 'var(--accent-success)';
        isTimeTraveling = false;
        
        // Restore current state if we were time traveling
        if (savedState) {
          state = savedState;
          updateStats();
        }
        if (savedTournament) {
          updateTournament(savedTournament);
        }
        return;
      }
      
      // Fetch history if not already time traveling
      if (!isTimeTraveling) {
        isTimeTraveling = true;
        savedState = state;  // Save current state
        document.getElementById('time-label').style.color = 'var(--accent-warning)';
      }
      
      // Calculate which event to show
      if (events.length > 0) {
        const eventIndex = Math.floor(events.length * (value / 100));
        const targetEvent = events[Math.max(0, eventIndex)];
        
        if (targetEvent) {
          const time = new Date(targetEvent.timestamp).toLocaleTimeString();
          document.getElementById('time-label').textContent = '⏪ ' + time;
          
          // Replay tournament state at this point
          try {
            const response = await fetch('/api/state/history');
            const history = await response.json();
            
            if (history && history.length > 0) {
              // Find state closest to this timestamp
              const historyIndex = Math.floor(history.length * (value / 100));
              const historicalState = history[Math.max(0, historyIndex)];
              
              if (historicalState && historicalState.state) {
                // Update UI with historical state
                state = historicalState.state;
                updateStats();
                
                // Update tournament with historical data
                if (historicalState.state.tournamentState) {
                  const histTournament = {
                    round: historicalState.state.tournamentState.round || 0,
                    hypotheses: historicalState.state.activeHypotheses || [],
                    rankings: historicalState.state.tournamentState.rankings || [],
                    leader: historicalState.state.tournamentState.leader || null,
                  };
                  savedTournament = savedTournament || histTournament;
                  updateTournament(histTournament);
                }
                
                // Clear and rebuild timeline up to this point
                const container = document.getElementById('event-timeline');
                container.innerHTML = '';
                
                const eventsToShow = events.slice(0, eventIndex + 1);
                eventsToShow.forEach(ev => {
                  addTimelineEvent(ev.event, ev.data, ev.timestamp);
                });
              }
            }
          } catch (err) {
            console.error('Time travel fetch error:', err);
          }
        }
      } else {
        document.getElementById('time-label').textContent = 'No history yet';
      }
    });
    
    // Success Modal Functions
    function showSuccessModal(eventData) {
      const modal = document.getElementById('successModal');
      
      // Update modal content
      document.getElementById('successFixText').textContent = 
        eventData.fixDescription || eventData.description || 'Issue resolved successfully';
      document.getElementById('successAttempts').textContent = 
        state?.attemptNumber || 1;
      document.getElementById('successConfidence').textContent = '100%';
      document.getElementById('successHypotheses').textContent = 
        state?.activeHypotheses?.length || events.filter(e => e.event === 'hypothesis:generated').length || 3;
      
      // Show modal
      modal.classList.add('show');
      
      // Create confetti
      createConfetti();
    }
    
    function closeSuccessModal() {
      const modal = document.getElementById('successModal');
      modal.classList.remove('show');
      
      // Clear confetti
      document.getElementById('confetti-container').innerHTML = '';
    }
    
    function showFailureModal(eventData) {
      const modal = document.getElementById('failureModal');
      
      // Update modal content
      document.getElementById('failureReason').textContent = 
        eventData.reason || 'max_attempts_exceeded';
      document.getElementById('failureAttempts').textContent = 
        state?.attemptNumber || 10;
      
      const leader = state?.tournamentState?.leader;
      document.getElementById('failureConfidence').textContent = leader 
        ? Math.round(leader.confidence * 100) + '%' 
        : '70%';
      
      // Add debugging suggestions - use contextual ones from event or fallback to generic
      const suggestions = eventData.failureSuggestions || [
        'Review the type errors at the specific line numbers mentioned',
        'Check for property name mismatches between interfaces',
        'Run npm run build to see the exact error messages'
      ];
      
      document.getElementById('failureSuggestions').innerHTML = 
        suggestions.map(s => '<div style="margin-bottom: 8px;">• ' + s + '</div>').join('');
      
      // Show modal
      modal.classList.add('show');
    }
    
    function closeFailureModal() {
      const modal = document.getElementById('failureModal');
      modal.classList.remove('show');
    }
    
    // Diff Modal Functions
    function showDiff(changeIndex) {
      const modal = document.getElementById('diffModal');
      const tabsContainer = document.getElementById('diffTabs');
      const contentContainer = document.getElementById('diffContent');
      
      // Get all file changes
      const allChanges = fileChanges.flatMap(fc => fc.changes);
      
      if (allChanges.length === 0) {
        contentContainer.innerHTML = '<div style="padding: 40px; text-align: center; color: var(--text-secondary);">No file changes recorded yet</div>';
        modal.classList.add('show');
        return;
      }
      
      // Build tabs for each file
      tabsContainer.innerHTML = allChanges.map((change, i) => {
        const fileName = change.file.split('/').pop();
        return '<button class="diff-tab' + (i === 0 ? ' active' : '') + '" onclick="showDiffTab(' + i + ')">' + fileName + '</button>';
      }).join('');
      
      // Show first file diff by default
      showDiffTab(0);
      
      modal.classList.add('show');
    }
    
    function showDiffTab(index) {
      const contentContainer = document.getElementById('diffContent');
      const tabs = document.querySelectorAll('.diff-tab');
      const allChanges = fileChanges.flatMap(fc => fc.changes);
      const change = allChanges[index];
      
      if (!change) return;
      
      // Update active tab
      tabs.forEach((tab, i) => {
        tab.classList.toggle('active', i === index);
      });
      
      // Generate diff HTML
      contentContainer.innerHTML = generateDiffHTML(change);
    }
    
    function generateDiffHTML(change) {
      const beforeLines = (change.before || '').split('\\n');
      const afterLines = (change.after || '').split('\\n');
      
      let html = '<div class="diff-file" style="border: 1px solid var(--border-color); border-radius: 12px; overflow: hidden;">';
      
      // Header with file name and badge
      html += '<div class="diff-file-header" style="background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(139, 92, 246, 0.1)); padding: 16px 20px; display: flex; align-items: center; justify-content: space-between;">';
      html += '<div style="display: flex; align-items: center; gap: 10px;">';
      html += '<span style="font-size: 18px;">📄</span>';
      html += '<span style="font-weight: 600; color: var(--text-primary);">' + change.file + '</span>';
      html += '</div>';
      
      if (!change.before) {
        html += '<span style="background: rgba(16, 185, 129, 0.2); color: #10b981; padding: 4px 12px; border-radius: 20px; font-size: 11px; font-weight: 600;">✨ NEW FILE</span>';
      } else {
        html += '<span style="background: rgba(99, 102, 241, 0.2); color: #8b5cf6; padding: 4px 12px; border-radius: 20px; font-size: 11px; font-weight: 600;">📝 MODIFIED</span>';
      }
      html += '</div>';
      
      // Explanation if available
      if (change.explanation) {
        html += '<div style="padding: 12px 20px; background: rgba(34, 211, 238, 0.05); border-bottom: 1px solid var(--border-color); display: flex; align-items: center; gap: 8px;">';
        html += '<span style="font-size: 16px;">💡</span>';
        html += '<span style="color: var(--accent-secondary); font-size: 13px;">' + change.explanation + '</span>';
        html += '</div>';
      }
      
      // Side-by-side container
      html += '<div style="display: grid; grid-template-columns: 1fr 1fr; min-height: 200px;">';
      
      // BEFORE column
      html += '<div style="border-right: 1px solid var(--border-color);">';
      html += '<div style="padding: 10px 16px; background: rgba(239, 68, 68, 0.1); font-size: 11px; font-weight: 600; color: #ef4444; text-transform: uppercase; letter-spacing: 1px; display: flex; align-items: center; gap: 6px;">';
      html += '<span>❌</span> Before';
      html += '</div>';
      html += '<div style="max-height: 300px; overflow-y: auto;">';
      if (change.before) {
        beforeLines.slice(0, 40).forEach((line, i) => {
          html += '<div style="display: flex; font-family: Monaco, Menlo, monospace; font-size: 11px; line-height: 1.6; background: rgba(239, 68, 68, 0.03);">';
          html += '<span style="min-width: 40px; padding: 0 8px; text-align: right; color: #64748b; background: rgba(0,0,0,0.1); user-select: none;">' + (i + 1) + '</span>';
          html += '<span style="flex: 1; padding: 0 12px; color: #f87171;">' + escapeHtml(line) + '</span>';
          html += '</div>';
        });
        if (beforeLines.length > 40) {
          html += '<div style="padding: 8px 16px; color: #64748b; font-size: 11px; font-style: italic;">... ' + (beforeLines.length - 40) + ' more lines</div>';
        }
      } else {
        html += '<div style="padding: 40px; text-align: center; color: #64748b; font-size: 12px;">(new file)</div>';
      }
      html += '</div></div>';
      
      // AFTER column
      html += '<div>';
      html += '<div style="padding: 10px 16px; background: rgba(16, 185, 129, 0.1); font-size: 11px; font-weight: 600; color: #10b981; text-transform: uppercase; letter-spacing: 1px; display: flex; align-items: center; gap: 6px;">';
      html += '<span>✅</span> After';
      html += '</div>';
      html += '<div style="max-height: 300px; overflow-y: auto;">';
      afterLines.slice(0, 40).forEach((line, i) => {
        html += '<div style="display: flex; font-family: Monaco, Menlo, monospace; font-size: 11px; line-height: 1.6; background: rgba(16, 185, 129, 0.03);">';
        html += '<span style="min-width: 40px; padding: 0 8px; text-align: right; color: #64748b; background: rgba(0,0,0,0.1); user-select: none;">' + (i + 1) + '</span>';
        html += '<span style="flex: 1; padding: 0 12px; color: #34d399;">' + escapeHtml(line) + '</span>';
        html += '</div>';
      });
      if (afterLines.length > 40) {
        html += '<div style="padding: 8px 16px; color: #64748b; font-size: 11px; font-style: italic;">... ' + (afterLines.length - 40) + ' more lines</div>';
      }
      html += '</div></div>';
      
      html += '</div>'; // close grid
      html += '</div>'; // close diff-file
      return html;
    }
    
    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }
    
    function closeDiffModal() {
      const modal = document.getElementById('diffModal');
      modal.classList.remove('show');
    }
    
    function createConfetti() {
      const container = document.getElementById('confetti-container');
      const colors = ['#10b981', '#22d3ee', '#f59e0b', '#ef4444', '#8b5cf6', '#6366f1'];
      
      for (let i = 0; i < 50; i++) {
        const confetti = document.createElement('div');
        confetti.className = 'confetti';
        confetti.style.left = Math.random() * 100 + '%';
        confetti.style.background = colors[Math.floor(Math.random() * colors.length)];
        confetti.style.animationDelay = Math.random() * 2 + 's';
        confetti.style.animationDuration = (2 + Math.random() * 2) + 's';
        container.appendChild(confetti);
      }
    }
    
    // Connect on load
    connect();
  </script>
</body>
</html>`;
}

export { TransparencyWSServer } from './ws-server.js';

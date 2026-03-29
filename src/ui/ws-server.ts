/**
 * REPAIR.ai - WebSocket Server
 * 
 * Real-time transparency channel for the UI.
 * Streams all agent events to connected clients.
 */

import { WebSocket, WebSocketServer } from 'ws';
import { Server } from 'http';
import { eventBus } from '../event-bus.js';

interface Client {
    ws: WebSocket;
    id: string;
    subscribedChannels: Set<string>;
}

export class TransparencyWSServer {
    private wss: WebSocketServer;
    private clients: Map<string, Client> = new Map();
    private eventHistory: { event: string; data: unknown; timestamp: number }[] = [];
    private maxHistory: number = 200;

    constructor(server: Server) {
        this.wss = new WebSocketServer({ server, path: '/ws' });
        this.setupEventBridge();
        this.setupWSHandlers();
    }

    /**
     * Setup bridge from event bus to WebSocket
     */
    private setupEventBridge(): void {
        // Bridge all relevant events to WebSocket
        const events = [
            'repair:started',
            'repair:completed',
            'state:updated',
            'state:snapshot',
            'hypothesis:generated',
            'hypothesis:updated',
            'hypothesis:rejected',
            'hypothesis:confirmed',
            'tournament:updated',
            'tournament:leader-changed',
            'action:started',
            'action:completed',
            'reflection:completed',
            'adversarial:injected',
            'adversarial:handled',
            'evidence:new',
            'safety:violation',
            'safety:warning',
            'fileChanges:applied',
        ];

        for (const eventName of events) {
            eventBus.on(eventName as any, (data: unknown) => {
                this.broadcast(eventName, data);
                this.recordEvent(eventName, data);
            });
        }
    }

    /**
     * Setup WebSocket connection handlers
     */
    private setupWSHandlers(): void {
        this.wss.on('connection', (ws, req) => {
            const clientId = this.generateClientId();
            const client: Client = {
                ws,
                id: clientId,
                subscribedChannels: new Set(['all']),
            };

            this.clients.set(clientId, client);
            console.log(`🔌 Client connected: ${clientId}`);

            // Send initial state (replay recent history)
            this.sendInitialState(client);

            // Handle messages from client
            ws.on('message', (message) => {
                try {
                    const data = JSON.parse(message.toString());
                    console.log(`🔵 WS message received from ${clientId}:`, data.type);
                    this.handleClientMessage(client, data);
                } catch (e) {
                    console.error('Invalid message from client:', e);
                }
            });

            // Handle disconnection
            ws.on('close', () => {
                this.clients.delete(clientId);
                console.log(`🔌 Client disconnected: ${clientId}`);
            });

            // Handle errors
            ws.on('error', (error) => {
                console.error(`WebSocket error for ${clientId}:`, error);
            });
        });
    }

    /**
     * Send initial state to new client
     */
    private sendInitialState(client: Client): void {
        // Send connection acknowledgment
        this.send(client, {
            type: 'connected',
            clientId: client.id,
            timestamp: Date.now(),
        });

        // Replay recent event history
        for (const event of this.eventHistory.slice(-50)) {
            this.send(client, {
                type: 'replay',
                event: event.event,
                data: event.data,
                timestamp: event.timestamp,
            });
        }

        // Send end of replay marker
        this.send(client, {
            type: 'replay-complete',
            timestamp: Date.now(),
        });
    }

    /**
     * Handle messages from clients
     */
    private handleClientMessage(client: Client, message: { type: string; payload?: any }): void {
        switch (message.type) {
            case 'subscribe':
                if (message.payload?.channels) {
                    for (const channel of message.payload.channels) {
                        client.subscribedChannels.add(channel);
                    }
                }
                break;

            case 'unsubscribe':
                if (message.payload?.channels) {
                    for (const channel of message.payload.channels) {
                        client.subscribedChannels.delete(channel);
                    }
                }
                break;

            case 'inject-adversarial':
                // Forward to event bus for MCP to handle
                console.log('🔵 WS: Received inject-adversarial message:', message.payload);
                eventBus.emit('adversarial:requested', message.payload);
                break;

            case 'request-history':
                // Send event history
                this.send(client, {
                    type: 'history',
                    events: this.eventHistory,
                    timestamp: Date.now(),
                });
                break;

            case 'ping':
                this.send(client, { type: 'pong', timestamp: Date.now() });
                break;
        }
    }

    /**
     * Broadcast event to all clients
     */
    private broadcast(event: string, data: unknown): void {
        const message = JSON.stringify({
            type: 'event',
            event,
            data,
            timestamp: Date.now(),
        });

        for (const client of this.clients.values()) {
            if (client.ws.readyState === WebSocket.OPEN) {
                // Check subscription
                if (client.subscribedChannels.has('all') ||
                    client.subscribedChannels.has(event.split(':')[0])) {
                    client.ws.send(message);
                }
            }
        }
    }

    /**
     * Send to specific client
     */
    private send(client: Client, data: unknown): void {
        if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(JSON.stringify(data));
        }
    }

    /**
     * Record event in history
     */
    private recordEvent(event: string, data: unknown): void {
        this.eventHistory.push({
            event,
            data,
            timestamp: Date.now(),
        });

        // Trim history
        if (this.eventHistory.length > this.maxHistory) {
            this.eventHistory = this.eventHistory.slice(-this.maxHistory);
        }
    }

    /**
     * Generate unique client ID
     */
    private generateClientId(): string {
        return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    }

    /**
     * Get connected client count
     */
    getClientCount(): number {
        return this.clients.size;
    }

    /**
     * Get event history
     */
    getHistory(): { event: string; data: unknown; timestamp: number }[] {
        return [...this.eventHistory];
    }

    /**
     * Close all connections
     */
    close(): void {
        for (const client of this.clients.values()) {
            client.ws.close();
        }
        this.wss.close();
    }
}

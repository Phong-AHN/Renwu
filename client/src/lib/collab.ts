/*
 * Yjs provider over the app's Socket.IO connection (see server/src/lib/collab.ts).
 * One provider per open Doc / Whiteboard: syncs the CRDT, relays awareness (cursors & names)
 * and re-syncs after reconnects.
 */
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { getSocket, onSocket } from './api';

export type CollabKind = 'doc' | 'whiteboard';

export class CollabProvider {
  doc = new Y.Doc();
  awareness: Awareness;
  synced = false;
  /** First sync done; `init` = this client should seed the empty document. */
  onSynced?: (init: boolean) => void;
  /** The server dropped the shared state (e.g. a version was restored) — reload. */
  onReset?: () => void;
  onStatus?: (s: 'connecting' | 'online' | 'offline') => void;
  private offs: (() => void)[] = [];
  private destroyed = false;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    public kind: CollabKind,
    public id: string,
  ) {
    this.awareness = new Awareness(this.doc);
    this.doc.on('update', this.onDocUpdate);
    this.awareness.on('update', this.onAwarenessUpdate);
    const mine = (p: { kind: string; id: string }) => p?.kind === kind && p?.id === id;
    this.offs.push(
      onSocket('collab:update', (p) => mine(p) && Y.applyUpdate(this.doc, new Uint8Array(p.update), this)),
      onSocket('collab:awareness', (p) => mine(p) && applyAwarenessUpdate(this.awareness, new Uint8Array(p.update), this)),
      onSocket('collab:awareness-remove', (p) => mine(p) && removeAwarenessStates(this.awareness, p.clients ?? [], this)),
      onSocket('collab:hello', (p) => mine(p) && this.sendAwareness([this.doc.clientID])),
      onSocket('collab:reset', (p) => mine(p) && this.onReset?.()),
    );
    this.attach();
  }

  private attach = () => {
    if (this.destroyed) return;
    const socket = getSocket();
    if (!socket) {
      this.retry = setTimeout(this.attach, 300);
      return;
    }
    socket.on('connect', this.join);
    socket.on('disconnect', this.onDisconnect);
    this.offs.push(() => {
      socket.off('connect', this.join);
      socket.off('disconnect', this.onDisconnect);
    });
    if (socket.connected) this.join();
    else this.onStatus?.('connecting');
  };

  private onDisconnect = () => this.onStatus?.('offline');

  private join = () => {
    const socket = getSocket();
    if (!socket || this.destroyed) return;
    socket.emit(
      'collab:join',
      { kind: this.kind, id: this.id, state: this.synced ? Y.encodeStateAsUpdate(this.doc) : undefined, clients: [this.doc.clientID] },
      (res: { error?: string; state?: ArrayBuffer; init?: boolean }) => {
        if (this.destroyed) return;
        if (res?.error) return this.onStatus?.('offline');
        if (res.state) Y.applyUpdate(this.doc, new Uint8Array(res.state), this);
        const first = !this.synced;
        this.synced = true;
        this.onStatus?.('online');
        this.sendAwareness([this.doc.clientID]);
        if (first) this.onSynced?.(!!res.init);
      },
    );
  };

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this || !this.synced) return;
    getSocket()?.emit('collab:update', { kind: this.kind, id: this.id, update });
  };

  private sendAwareness(clients: number[]) {
    if (!this.synced) return;
    getSocket()?.emit('collab:awareness', { kind: this.kind, id: this.id, update: encodeAwarenessUpdate(this.awareness, clients), clients: [this.doc.clientID] });
  }

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return;
    this.sendAwareness([...added, ...updated, ...removed]);
  };

  /** Everyone currently in the document (including me). */
  peers() {
    return [...this.awareness.getStates().entries()].map(([clientId, s]) => ({ clientId, ...(s.user ?? {}), cursor: s.cursor })) as {
      clientId: number;
      name?: string;
      color?: string;
      id?: string;
      cursor?: { x: number; y: number } | null;
    }[];
  }

  destroy() {
    if (this.destroyed) return;
    clearTimeout(this.retry);
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'local');
    getSocket()?.emit('collab:leave', { kind: this.kind, id: this.id, clients: [this.doc.clientID] });
    this.destroyed = true;
    this.offs.forEach((f) => f());
    this.doc.off('update', this.onDocUpdate);
    this.awareness.destroy();
    this.doc.destroy();
  }
}

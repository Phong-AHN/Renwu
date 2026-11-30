/*
 * Realtime co-editing (Docs and Whiteboards) with Yjs CRDTs over Socket.IO.
 *
 * The web process keeps one Y.Doc per open item, applies every client update to it, fans updates
 * out to the other editors in the room and persists the merged state (debounced) to the database.
 * Awareness (cursors, names, selections) is relayed as-is. Because the merged state lives in this
 * process, co-editing assumes a single web instance (Railway runs one replica).
 */
import * as Y from 'yjs';
import type { Server, Socket } from 'socket.io';
import { prisma } from './core.js';
import { authorize } from './access.js';

export type CollabKind = 'doc' | 'whiteboard';

interface Room {
  key: string;
  kind: CollabKind;
  id: string;
  doc: Y.Doc;
  // socket id → the editors (Y.Doc client ids) it has open here. A tab can briefly hold two
  // editors for the same item (remounts), so one editor leaving must not drop the other.
  members: Map<string, Set<number>>;
  initializing: { socket: string; client: number } | null; // editor allowed to seed an empty Doc from its HTML
  timer: ReturnType<typeof setTimeout> | null;
  unload: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, Room>();
let io: Server | null = null;
const roomName = (r: { kind: string; id: string }) => `collab:${r.kind}:${r.id}`;

async function loadState(kind: CollabKind, id: string): Promise<Uint8Array | null> {
  const row = kind === 'doc' ? await prisma.doc.findUnique({ where: { id }, select: { ydoc: true } }) : await prisma.whiteboard.findUnique({ where: { id }, select: { ydoc: true } });
  return row?.ydoc ? new Uint8Array(row.ydoc) : null;
}

async function persist(room: Room) {
  room.timer = null;
  const state = Buffer.from(Y.encodeStateAsUpdate(room.doc));
  if (room.kind === 'doc') {
    await prisma.doc.update({ where: { id: room.id }, data: { ydoc: state } }).catch(() => undefined);
  } else {
    const elements = room.doc.getMap('elements').toJSON();
    await prisma.whiteboard.update({ where: { id: room.id }, data: { ydoc: state, preview: JSON.stringify(Object.values(elements).slice(0, 400)) } }).catch(() => undefined);
  }
}

function schedulePersist(room: Room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = setTimeout(() => void persist(room), 1500);
}

async function getRoom(kind: CollabKind, id: string): Promise<Room> {
  const key = `${kind}:${id}`;
  let room = rooms.get(key);
  if (room) {
    if (room.unload) clearTimeout(room.unload);
    room.unload = null;
    return room;
  }
  const doc = new Y.Doc();
  const state = await loadState(kind, id);
  if (state) Y.applyUpdate(doc, state, 'db');
  room = { key, kind, id, doc, members: new Map(), initializing: null, timer: null, unload: null };
  const r = room;
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'db') return;
    const from = typeof origin === 'string' ? origin : undefined;
    const target = io?.to(roomName(r));
    (from ? target?.except(from) : target)?.emit('collab:update', { kind, id, update });
    schedulePersist(r);
  });
  rooms.set(key, room);
  return room;
}

const ints = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []);

/** An editor (or, without `only`, every editor of this socket) leaves the room. */
function leave(socket: Socket, room: Room, only?: number[]) {
  const mine = room.members.get(socket.id) ?? new Set<number>();
  const gone = only ? only.filter((c) => mine.has(c)) : [...mine];
  gone.forEach((c) => mine.delete(c));
  if (room.initializing?.socket === socket.id && (!only || gone.includes(room.initializing.client))) room.initializing = null;
  if (gone.length) socket.to(roomName(room)).emit('collab:awareness-remove', { kind: room.kind, id: room.id, clients: gone });
  if (only && mine.size) return; // this tab still has another editor open here
  if (only && !gone.length && !room.members.has(socket.id)) return;
  room.members.delete(socket.id);
  socket.leave(roomName(room));
  if (!room.members.size) {
    room.unload = setTimeout(async () => {
      if (room.members.size) return;
      if (room.timer) {
        clearTimeout(room.timer);
        await persist(room);
      }
      room.doc.destroy();
      rooms.delete(room.key);
    }, 60_000);
  }
}

const isEmptyDoc = (room: Room) => room.doc.getXmlFragment('default').length === 0;

export function attachCollab(server: Server, socket: Socket, userId: string) {
  io = server;
  type Ref = { kind: CollabKind; id: string };
  const valid = (p: Ref | undefined): p is Ref => !!p && (p.kind === 'doc' || p.kind === 'whiteboard') && typeof p.id === 'string';

  // Editors that left while their (async) join was still loading — don't add them afterwards.
  const leftEarly = new Set<string>();
  const editorKey = (p: Ref, c: number) => `${p.kind}:${p.id}:${c}`;

  socket.on('collab:join', async (p: Ref & { state?: Uint8Array; clients?: number[] }, ack?: (r: unknown) => void) => {
    if (!valid(p)) return ack?.({ error: 'invalid' });
    try {
      await authorize(userId, p.kind, p.id);
    } catch {
      return ack?.({ error: 'forbidden' });
    }
    const room = await getRoom(p.kind, p.id);
    const clients = ints(p.clients);
    if (clients.some((c) => leftEarly.delete(editorKey(p, c)))) {
      if (!room.members.size && !room.unload) leave(socket, room); // schedules the unload of an unused room
      return ack?.({ error: 'left' });
    }
    socket.join(roomName(room));
    const mine = room.members.get(socket.id) ?? new Set<number>();
    clients.forEach((c) => mine.add(c));
    room.members.set(socket.id, mine);
    // A reconnecting editor may hold changes the server hasn't seen yet — merging is idempotent.
    if (p.state) Y.applyUpdate(room.doc, new Uint8Array(p.state), socket.id);
    let init = false;
    // Only one editor seeds an empty Doc. A newer editor in the same tab replaces the old one.
    if (room.kind === 'doc' && isEmptyDoc(room) && (!room.initializing || room.initializing.socket === socket.id)) {
      room.initializing = { socket: socket.id, client: clients[0] ?? 0 };
      init = true;
    }
    ack?.({ state: Y.encodeStateAsUpdate(room.doc), init });
    socket.to(roomName(room)).emit('collab:hello', { kind: room.kind, id: room.id });
  });

  socket.on('collab:update', (p: Ref & { update: Uint8Array }) => {
    if (!valid(p) || !p.update) return;
    const room = rooms.get(`${p.kind}:${p.id}`);
    if (!room?.members.has(socket.id)) return;
    try {
      Y.applyUpdate(room.doc, new Uint8Array(p.update), socket.id);
    } catch (e) {
      console.error('[collab] bad update', e instanceof Error ? e.message : e);
    }
    if (room.initializing?.socket === socket.id) room.initializing = null;
  });

  socket.on('collab:awareness', (p: Ref & { update: Uint8Array; clients?: number[] }) => {
    if (!valid(p)) return;
    const room = rooms.get(`${p.kind}:${p.id}`);
    if (!room?.members.has(socket.id)) return;
    ints(p.clients).forEach((c) => room.members.get(socket.id)!.add(c));
    socket.to(roomName(room)).emit('collab:awareness', { kind: p.kind, id: p.id, update: p.update });
  });

  socket.on('collab:leave', (p: Ref & { clients?: number[] }) => {
    if (!valid(p)) return;
    const room = rooms.get(`${p.kind}:${p.id}`);
    const clients = Array.isArray(p.clients) ? ints(p.clients) : undefined;
    const mine = room?.members.get(socket.id);
    clients?.filter((c) => !mine?.has(c)).forEach((c) => leftEarly.add(editorKey(p, c)));
    if (room) leave(socket, room, clients);
  });

  socket.on('disconnect', () => {
    for (const room of rooms.values()) if (room.members.has(socket.id)) leave(socket, room);
  });
}

/**
 * Content was replaced outside the editor (version restore, API write): drop the CRDT state so
 * editors reload and the next one seeds itself from the new HTML.
 */
export async function resetCollab(kind: CollabKind, id: string) {
  const room = rooms.get(`${kind}:${id}`);
  if (room) {
    if (room.timer) clearTimeout(room.timer);
    room.doc.destroy();
    rooms.delete(room.key);
    io?.to(roomName(room)).emit('collab:reset', { kind, id });
  }
  if (kind === 'doc') await prisma.doc.update({ where: { id }, data: { ydoc: null } }).catch(() => undefined);
  else await prisma.whiteboard.update({ where: { id }, data: { ydoc: null } }).catch(() => undefined);
}

/** Persist everything (graceful shutdown). */
export async function flushCollab() {
  for (const room of rooms.values()) {
    if (room.timer) {
      clearTimeout(room.timer);
      await persist(room);
    }
  }
}

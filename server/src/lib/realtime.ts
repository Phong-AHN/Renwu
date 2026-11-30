import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Emitter } from '@socket.io/redis-emitter';
import { prisma, verifyToken } from './core.js';
import { createRedis, hasRedis } from './redis.js';
import { attachCollab } from './collab.js';

/**
 * Events go out through the Socket.IO server in the web process, or through a Redis
 * emitter in the worker process. With Redis configured, the adapter fans events out
 * across every web instance, so the app can scale horizontally.
 */
let io: Server | null = null;
let emitter: Emitter | null = null;

type Broadcaster = Pick<Server, 'to' | 'in'>;
const target = (): Broadcaster | null => io ?? (emitter as unknown as Broadcaster | null);

export function setEmitter(e: Emitter) {
  emitter = e;
}

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: true, credentials: true }, path: '/socket.io' });

  if (hasRedis()) {
    const pub = createRedis();
    const sub = pub.duplicate();
    pub.on('error', (e) => console.error('[redis pub]', e.message));
    sub.on('error', (e) => console.error('[redis sub]', e.message));
    io.adapter(createAdapter(pub, sub));
    console.log('Realtime: Redis adapter enabled');
  }

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    const userId = token ? verifyToken(token) : null;
    if (!userId) return next(new Error('unauthorized'));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.userId as string;
    attachCollab(io!, socket, userId);
    socket.join(`user:${userId}`);
    const memberships = await prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } });
    for (const m of memberships) socket.join(`ws:${m.workspaceId}`);

    socket.on('workspace:join', async (workspaceId: string) => {
      const ok = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      });
      if (ok) socket.join(`ws:${workspaceId}`);
    });

    // Lightweight presence: who is viewing which task.
    socket.on('presence:task', (payload: { workspaceId: string; taskId: string | null }) => {
      if (!payload?.workspaceId || !socket.rooms.has(`ws:${payload.workspaceId}`)) return;
      socket.to(`ws:${payload.workspaceId}`).emit('presence:task', { userId, taskId: payload.taskId });
    });

    socket.on('chat:typing', (payload: { workspaceId: string; channelId: string }) => {
      if (!payload?.workspaceId || !socket.rooms.has(`ws:${payload.workspaceId}`)) return;
      socket.to(`ws:${payload.workspaceId}`).emit('chat:typing', { userId, channelId: payload.channelId });
    });
  });
  return io;
}

export type QueryKey = (string | number | null)[];

/** Tell every client in the workspace (except the originating socket) to refetch these query keys. */
export function invalidate(workspaceId: string, keys: QueryKey[], exceptSocket?: string) {
  const t = target();
  if (!t) return;
  const room = t.to(`ws:${workspaceId}`);
  (exceptSocket ? room.except(exceptSocket) : room).emit('invalidate', { keys });
}

export function emitToWorkspace(workspaceId: string, event: string, payload: unknown, exceptSocket?: string) {
  const t = target();
  if (!t) return;
  const room = t.to(`ws:${workspaceId}`);
  (exceptSocket ? room.except(exceptSocket) : room).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  target()?.to(`user:${userId}`).emit(event, payload);
}

export function joinUserToWorkspace(userId: string, workspaceId: string) {
  target()?.in(`user:${userId}`).socketsJoin(`ws:${workspaceId}`);
}

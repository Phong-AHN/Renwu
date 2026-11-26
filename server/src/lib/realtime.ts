import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { prisma, verifyToken } from './core.js';

let io: Server | null = null;

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: true, credentials: true }, path: '/socket.io' });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    const userId = token ? verifyToken(token) : null;
    if (!userId) return next(new Error('unauthorized'));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.userId as string;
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
      if (!payload?.workspaceId) return;
      socket.to(`ws:${payload.workspaceId}`).emit('presence:task', { userId, taskId: payload.taskId });
    });

    socket.on('chat:typing', (payload: { workspaceId: string; channelId: string }) => {
      if (!payload?.workspaceId) return;
      socket.to(`ws:${payload.workspaceId}`).emit('chat:typing', { userId, channelId: payload.channelId });
    });
  });
  return io;
}

export type QueryKey = (string | number | null)[];

/** Tell every client in the workspace (except the originating socket) to refetch these query keys. */
export function invalidate(workspaceId: string, keys: QueryKey[], exceptSocket?: string) {
  if (!io) return;
  const room = io.to(`ws:${workspaceId}`);
  (exceptSocket ? room.except(exceptSocket) : room).emit('invalidate', { keys });
}

export function emitToWorkspace(workspaceId: string, event: string, payload: unknown, exceptSocket?: string) {
  if (!io) return;
  const room = io.to(`ws:${workspaceId}`);
  (exceptSocket ? room.except(exceptSocket) : room).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  io?.to(`user:${userId}`).emit(event, payload);
}

export function joinUserToWorkspace(userId: string, workspaceId: string) {
  io?.in(`user:${userId}`).socketsJoin(`ws:${workspaceId}`);
}

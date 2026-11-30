import { Router } from 'express';
import { z } from 'zod';
import { prisma, userSelect, parseJSON, badRequest, forbidden, htmlToText } from '../lib/core.js';
import { authorize, requireMember, listScope, visibleSpaceIds, docScope } from '../lib/access.js';
import { invalidate, emitToWorkspace } from '../lib/realtime.js';
import { broadcastTask, notifyUsers, taskAudience, addWatchers, mentionIds, emitTaskEvent } from '../lib/tasks.js';

/** Comments, notifications, search and chat. */
const router = Router();

function toggleReaction(raw: string, emoji: string, userId: string) {
  const reactions = parseJSON<Record<string, string[]>>(raw, {});
  const users = new Set(reactions[emoji] ?? []);
  if (users.has(userId)) users.delete(userId);
  else users.add(userId);
  if (users.size) reactions[emoji] = [...users];
  else delete reactions[emoji];
  return reactions;
}

/* ----------------------------- Comments ----------------------------- */

router.post('/tasks/:id/comments', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const body = z.object({ body: z.string().min(1), parentId: z.string().nullable().optional() }).parse(req.body);
  if (!htmlToText(body.body) && !body.body.includes('<img')) throw badRequest('Comment cannot be empty');
  const comment = await prisma.comment.create({
    data: { taskId: req.params.id, userId: req.userId, body: body.body, parentId: body.parentId ?? null },
    include: { user: { select: userSelect } },
  });
  const audience = await taskAudience(req.params.id);
  const mentioned = mentionIds(body.body);
  await addWatchers(req.params.id, [req.userId]);
  const preview = htmlToText(body.body, 100);
  await notifyUsers({
    workspaceId,
    actorId: req.userId,
    taskId: req.params.id,
    type: 'mention',
    text: `mentioned you: "${preview}"`,
    userIds: mentioned,
  });
  await notifyUsers({
    workspaceId,
    actorId: req.userId,
    taskId: req.params.id,
    type: 'comment',
    text: `commented: "${preview}"`,
    userIds: audience.filter((u) => !mentioned.includes(u)),
  });
  await emitTaskEvent({ type: 'comment_added', taskId: req.params.id, workspaceId, actorId: req.userId, data: { commentId: comment.id } });
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json({ ...comment, reactions: {} });
});

router.patch('/comments/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'comment', req.params.id);
  const body = z.object({ body: z.string().min(1).optional(), resolved: z.boolean().optional() }).parse(req.body);
  const existing = await prisma.comment.findUniqueOrThrow({ where: { id: req.params.id } });
  if (body.body !== undefined && existing.userId !== req.userId) throw forbidden('You can only edit your own comments');
  const c = await prisma.comment.update({ where: { id: req.params.id }, data: body });
  if (c.taskId) broadcastTask(workspaceId, [c.taskId], req.socketId);
  res.json(c);
});

router.delete('/comments/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'comment', req.params.id);
  const existing = await prisma.comment.findUniqueOrThrow({ where: { id: req.params.id } });
  const m = await requireMember(req.userId, workspaceId);
  if (existing.userId !== req.userId && !['owner', 'admin'].includes(m.role)) throw forbidden();
  await prisma.comment.delete({ where: { id: req.params.id } });
  if (existing.taskId) broadcastTask(workspaceId, [existing.taskId], req.socketId);
  res.json({ ok: true });
});

router.post('/comments/:id/reactions', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'comment', req.params.id);
  const { emoji } = z.object({ emoji: z.string().min(1).max(16) }).parse(req.body);
  const c = await prisma.comment.findUniqueOrThrow({ where: { id: req.params.id } });
  const reactions = toggleReaction(c.reactions, emoji, req.userId);
  await prisma.comment.update({ where: { id: c.id }, data: { reactions: JSON.stringify(reactions) } });
  if (c.taskId) broadcastTask(workspaceId, [c.taskId], req.socketId);
  res.json({ reactions });
});

/* ----------------------------- Notifications ----------------------------- */

router.get('/notifications', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  const items = await prisma.notification.findMany({
    where: { userId: req.userId, workspaceId },
    include: {
      actor: { select: userSelect },
      task: {
        select: {
          id: true,
          name: true,
          seq: true,
          status: true,
          list: { select: { id: true, name: true, space: { select: { name: true, color: true } } } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  res.json(items);
});

router.patch('/notifications/:id', async (req, res) => {
  const body = z
    .object({ read: z.boolean().optional(), later: z.boolean().optional(), cleared: z.boolean().optional() })
    .parse(req.body);
  const n = await prisma.notification.findUnique({ where: { id: req.params.id } });
  if (!n || n.userId !== req.userId) throw forbidden();
  res.json(await prisma.notification.update({ where: { id: n.id }, data: body }));
});

router.post('/notifications/bulk', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      ids: z.array(z.string()).optional(),
      data: z.object({ read: z.boolean().optional(), later: z.boolean().optional(), cleared: z.boolean().optional() }),
    })
    .parse(req.body);
  await prisma.notification.updateMany({
    where: { userId: req.userId, workspaceId: body.workspaceId, ...(body.ids ? { id: { in: body.ids } } : {}) },
    data: body.data,
  });
  res.json({ ok: true });
});

/* ----------------------------- Search ----------------------------- */

router.get('/search', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const q = String(req.query.q || '').trim();
  const me = await requireMember(req.userId, workspaceId);
  if (!q) return res.json({ tasks: [], lists: [], folders: [], spaces: [], docs: [], people: [] });
  const scope = await listScope(req.userId, workspaceId, me.role);
  const spaceIds = await visibleSpaceIds(req.userId, workspaceId, me.role);
  const spaceFilter = spaceIds ? { id: { in: spaceIds } } : {};
  const docFilter = await docScope(req.userId, workspaceId, me.role);
  const seqMatch = /^(?:[A-Za-z]+-)?(\d+)$/.exec(q);
  const [tasks, lists, folders, spaces, docs, people] = await Promise.all([
    prisma.task.findMany({
      where: {
        workspaceId,
        archived: false,
        list: scope,
        OR: [
          { name: { contains: q, mode: 'insensitive' as const } },
          { description: { contains: q, mode: 'insensitive' as const } },
          ...(seqMatch ? [{ seq: Number(seqMatch[1]) }] : []),
        ],
      },
      select: {
        id: true,
        name: true,
        seq: true,
        status: true,
        list: { select: { id: true, name: true, space: { select: { name: true, color: true } } } },
      },
      take: 12,
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.list.findMany({
      where: { name: { contains: q, mode: 'insensitive' as const }, archived: false, space: { workspaceId, ...spaceFilter } },
      select: { id: true, name: true, color: true, space: { select: { name: true, color: true } } },
      take: 6,
    }),
    prisma.folder.findMany({
      where: { name: { contains: q, mode: 'insensitive' as const }, archived: false, space: { workspaceId, ...spaceFilter } },
      select: { id: true, name: true, space: { select: { name: true, color: true } } },
      take: 5,
    }),
    prisma.space.findMany({
      where: { name: { contains: q, mode: 'insensitive' as const }, archived: false, workspaceId, ...spaceFilter },
      select: { id: true, name: true, color: true },
      take: 5,
    }),
    prisma.doc.findMany({
      where: { ...docFilter,  workspaceId, archived: false, OR: [{ title: { contains: q, mode: 'insensitive' as const } }, { content: { contains: q, mode: 'insensitive' as const } }] },
      select: { id: true, title: true, icon: true, updatedAt: true },
      take: 6,
    }),
    prisma.user.findMany({
      where: { memberships: { some: { workspaceId } }, OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { email: { contains: q, mode: 'insensitive' as const } }] },
      select: userSelect,
      take: 5,
    }),
  ]);
  res.json({ tasks, lists, folders, spaces, docs, people });
});

/* ----------------------------- Chat ----------------------------- */

router.get('/chat/channels', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId, { notGuest: true });
  const channels = await prisma.chatChannel.findMany({
    where: { workspaceId },
    orderBy: { createdAt: 'asc' },
    include: {
      messages: { orderBy: { createdAt: 'desc' }, take: 1, include: { user: { select: userSelect } } },
      _count: { select: { messages: true } },
    },
  });
  res.json(channels);
});

router.post('/chat/channels', async (req, res) => {
  const body = z
    .object({ workspaceId: z.string(), name: z.string().trim().min(1), description: z.string().default('') })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const channel = await prisma.chatChannel.create({
    data: { ...body, name: body.name.toLowerCase().replace(/\s+/g, '-') },
  });
  invalidate(body.workspaceId, [['channels', body.workspaceId]], req.socketId);
  res.json(channel);
});

router.patch('/chat/channels/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), description: z.string().optional() }).parse(req.body);
  const c = await prisma.chatChannel.update({ where: { id: req.params.id }, data: body });
  invalidate(workspaceId, [['channels', workspaceId]], req.socketId);
  res.json(c);
});

router.delete('/chat/channels/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id, { admin: true });
  await prisma.chatChannel.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['channels', workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.get('/chat/channels/:id/messages', async (req, res) => {
  await authorize(req.userId, 'channel', req.params.id);
  const messages = await prisma.chatMessage.findMany({
    where: { channelId: req.params.id },
    include: { user: { select: userSelect } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  res.json(messages.reverse().map((m) => ({ ...m, reactions: parseJSON(m.reactions, {}) })));
});

router.post('/chat/channels/:id/messages', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id);
  const { body } = z.object({ body: z.string().min(1) }).parse(req.body);
  const msg = await prisma.chatMessage.create({
    data: { channelId: req.params.id, userId: req.userId, body },
    include: { user: { select: userSelect }, channel: { select: { name: true } } },
  });
  const mentioned = mentionIds(body);
  await notifyUsers({
    workspaceId,
    actorId: req.userId,
    type: 'chat_mention',
    text: `mentioned you in #${msg.channel.name}: "${htmlToText(body, 100)}"`,
    userIds: mentioned,
  });
  emitToWorkspace(workspaceId, 'chat:message', { channelId: req.params.id }, req.socketId);
  invalidate(workspaceId, [['messages', req.params.id], ['channels', workspaceId]], req.socketId);
  res.json({ ...msg, reactions: {} });
});

router.patch('/chat/messages/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const { body } = z.object({ body: z.string().min(1) }).parse(req.body);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  if (m.userId !== req.userId) throw forbidden('You can only edit your own messages');
  const updated = await prisma.chatMessage.update({ where: { id: m.id }, data: { body } });
  invalidate(workspaceId, [['messages', m.channelId]], req.socketId);
  res.json(updated);
});

router.delete('/chat/messages/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  if (m.userId !== req.userId) throw forbidden('You can only delete your own messages');
  await prisma.chatMessage.delete({ where: { id: m.id } });
  invalidate(workspaceId, [['messages', m.channelId], ['channels', workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.post('/chat/messages/:id/reactions', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const { emoji } = z.object({ emoji: z.string().min(1).max(16) }).parse(req.body);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  const reactions = toggleReaction(m.reactions, emoji, req.userId);
  await prisma.chatMessage.update({ where: { id: m.id }, data: { reactions: JSON.stringify(reactions) } });
  invalidate(workspaceId, [['messages', m.channelId]], req.socketId);
  res.json({ reactions });
});

export default router;

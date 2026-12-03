import { Router } from 'express';
import { z } from 'zod';
import { prisma, userSelect, parseJSON, badRequest, forbidden, htmlToText } from '../lib/core.js';
import { authorize, requireMember, listScope, visibleSpaceIds, docScope } from '../lib/access.js';
import { invalidate, emitToWorkspace, emitToUser } from '../lib/realtime.js';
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

/** Assigned comments: the assignee must be a member of the workspace. */
async function checkAssignee(workspaceId: string, userId: string | null | undefined) {
  if (!userId) return;
  const m = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!m) throw badRequest('That person is not a member of this workspace');
}

async function notifyAssignedComment(workspaceId: string, actorId: string, c: { id: string; body: string; taskId: string | null; docId: string | null; assigneeId: string | null }) {
  if (!c.assigneeId) return;
  const where = c.docId ? ` in “${(await prisma.doc.findUnique({ where: { id: c.docId }, select: { title: true } }))?.title || 'Untitled'}”` : '';
  await notifyUsers({
    workspaceId,
    actorId,
    taskId: c.taskId ?? undefined,
    type: 'comment_assigned',
    text: `assigned you a comment${where}: "${htmlToText(c.body, 100)}"`,
    userIds: [c.assigneeId],
  });
}

const commentInclude = { user: { select: userSelect }, assignee: { select: userSelect } } as const;

router.post('/tasks/:id/comments', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const body = z.object({ body: z.string().min(1), parentId: z.string().nullable().optional(), assigneeId: z.string().nullable().optional() }).parse(req.body);
  if (!htmlToText(body.body) && !body.body.includes('<img')) throw badRequest('Comment cannot be empty');
  await checkAssignee(workspaceId, body.assigneeId);
  const comment = await prisma.comment.create({
    data: { taskId: req.params.id, userId: req.userId, body: body.body, parentId: body.parentId ?? null, assigneeId: body.assigneeId ?? null },
    include: commentInclude,
  });
  await notifyAssignedComment(workspaceId, req.userId, comment);
  const audience = await taskAudience(req.params.id);
  const mentioned = await mentionIds(body.body);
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
    userIds: audience.filter((u) => !mentioned.includes(u) && u !== comment.assigneeId),
  });
  await emitTaskEvent({ type: 'comment_added', taskId: req.params.id, workspaceId, actorId: req.userId, data: { commentId: comment.id } });
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json({ ...comment, reactions: {} });
});

router.patch('/comments/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'comment', req.params.id);
  const body = z
    .object({ body: z.string().min(1).optional(), resolved: z.boolean().optional(), assigneeId: z.string().nullable().optional() })
    .parse(req.body);
  const existing = await prisma.comment.findUniqueOrThrow({ where: { id: req.params.id } });
  if (body.body !== undefined && existing.userId !== req.userId) throw forbidden('You can only edit your own comments');
  await checkAssignee(workspaceId, body.assigneeId);
  const data: Record<string, unknown> = {};
  if (body.body !== undefined) data.body = body.body;
  if (body.assigneeId !== undefined) {
    data.assigneeId = body.assigneeId;
    // Re-assigning opens the action item again.
    if (body.assigneeId && body.assigneeId !== existing.assigneeId) Object.assign(data, { resolved: false, resolvedAt: null, resolvedById: null });
  }
  if (body.resolved !== undefined) Object.assign(data, { resolved: body.resolved, resolvedAt: body.resolved ? new Date() : null, resolvedById: body.resolved ? req.userId : null });
  const c = await prisma.comment.update({ where: { id: req.params.id }, data, include: commentInclude });
  if (body.assigneeId && body.assigneeId !== existing.assigneeId) await notifyAssignedComment(workspaceId, req.userId, c);
  if (body.resolved && !existing.resolved && existing.assigneeId && existing.userId !== req.userId) {
    await notifyUsers({
      workspaceId,
      actorId: req.userId,
      taskId: c.taskId ?? undefined,
      type: 'comment_resolved',
      text: `resolved your comment: "${htmlToText(c.body, 100)}"`,
      userIds: [existing.userId],
    });
  }
  if (c.taskId) broadcastTask(workspaceId, [c.taskId], req.socketId);
  if (c.docId) invalidate(workspaceId, [['doc-comments', c.docId]], req.socketId);
  invalidate(workspaceId, [['assigned-comments', workspaceId]]);
  res.json({ ...c, reactions: parseJSON(c.reactions, {}) });
});

/** My open assigned comments (Home → Assigned comments). */
router.get('/comments/assigned', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId);
  const visible = await visibleSpaceIds(req.userId, workspaceId, me.role);
  const spaceFilter = visible ? { list: { spaceId: { in: visible } } } : {};
  const rows = await prisma.comment.findMany({
    where: {
      assigneeId: req.userId,
      resolved: false,
      OR: [{ task: { workspaceId, archived: false, ...spaceFilter } }, { doc: { workspaceId, archived: false } }],
    },
    include: {
      user: { select: userSelect },
      task: { select: { id: true, name: true, seq: true, status: { select: { name: true, color: true, type: true } }, list: { select: { name: true } } } },
      doc: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  res.json(rows.map(({ reactions: _r, ...c }) => c));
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

const attachmentSchema = z.object({ name: z.string().max(255), url: z.string().regex(/^\/uploads\/[\w.-]+$/), size: z.number().int().min(0), mimeType: z.string().max(120) });
const msgOut = <T extends { reactions: string; attachments: string }>(m: T) => ({ ...m, reactions: parseJSON(m.reactions, {}), attachments: parseJSON(m.attachments, []) });

router.get('/chat/channels', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId, { notGuest: true });
  // Public channels + private channels and DMs the user belongs to.
  const channels = await prisma.chatChannel.findMany({
    where: { workspaceId, OR: [{ type: 'channel' }, { members: { some: { userId: req.userId } } }] },
    orderBy: { createdAt: 'asc' },
    include: {
      messages: { where: { parentId: null }, orderBy: { createdAt: 'desc' }, take: 1, include: { user: { select: userSelect } } },
      members: { include: { user: { select: userSelect } } },
      _count: { select: { messages: true } },
    },
  });
  const out = [];
  for (const c of channels) {
    const mine = c.members.find((m) => m.userId === req.userId);
    const unread = await prisma.chatMessage.count({
      where: { channelId: c.id, userId: { not: req.userId }, ...(mine?.lastReadAt ? { createdAt: { gt: mine.lastReadAt } } : c.type === 'channel' ? { id: '__none__' } : {}) },
    });
    out.push({
      ...c,
      messages: c.messages.map(msgOut),
      members: c.members.map((m) => m.user),
      unread,
    });
  }
  res.json(out);
});

router.post('/chat/channels', async (req, res) => {
  const body = z
    .object({ workspaceId: z.string(), name: z.string().trim().min(1).max(80), description: z.string().max(300).default(''), private: z.boolean().default(false), memberIds: z.array(z.string()).max(200).default([]) })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const valid = body.private
    ? (await prisma.workspaceMember.findMany({ where: { workspaceId: body.workspaceId, userId: { in: [...body.memberIds, req.userId] } }, select: { userId: true } })).map((m) => m.userId)
    : [];
  const channel = await prisma.chatChannel.create({
    data: {
      workspaceId: body.workspaceId,
      name: body.name.toLowerCase().replace(/\s+/g, '-'),
      description: body.description,
      type: body.private ? 'private' : 'channel',
      members: body.private ? { create: valid.map((userId) => ({ userId })) } : undefined,
    },
  });
  invalidate(body.workspaceId, [['channels', body.workspaceId]], req.socketId);
  res.json(channel);
});

/** Open (or create) the direct-message conversation with another member. */
router.post('/chat/dm', async (req, res) => {
  const { workspaceId, userId } = z.object({ workspaceId: z.string(), userId: z.string() }).parse(req.body);
  await requireMember(req.userId, workspaceId, { notGuest: true });
  await requireMember(userId, workspaceId);
  const ids = [...new Set([req.userId, userId])].sort();
  const name = `dm-${ids.join('-')}`;
  let channel = await prisma.chatChannel.findFirst({ where: { workspaceId, type: 'dm', name } });
  if (!channel) {
    channel = await prisma.chatChannel.create({ data: { workspaceId, type: 'dm', name, members: { create: ids.map((u) => ({ userId: u })) } } });
    for (const u of ids) emitToUser(u, 'invalidate', { keys: [['channels', workspaceId]] });
  }
  res.json(channel);
});

router.patch('/chat/channels/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), description: z.string().optional(), memberIds: z.array(z.string()).optional() }).parse(req.body);
  const { memberIds, ...data } = body;
  const c = await prisma.chatChannel.update({ where: { id: req.params.id }, data });
  if (memberIds && c.type === 'private') {
    const valid = (await prisma.workspaceMember.findMany({ where: { workspaceId, userId: { in: [...memberIds, req.userId] } }, select: { userId: true } })).map((m) => m.userId);
    await prisma.chatChannelMember.deleteMany({ where: { channelId: c.id, userId: { notIn: valid } } });
    await prisma.chatChannelMember.createMany({ data: valid.map((userId) => ({ channelId: c.id, userId })), skipDuplicates: true });
  }
  invalidate(workspaceId, [['channels', workspaceId]], req.socketId);
  res.json(c);
});

router.delete('/chat/channels/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id, { admin: true });
  await prisma.chatChannel.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['channels', workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.post('/chat/channels/:id/read', async (req, res) => {
  await authorize(req.userId, 'channel', req.params.id);
  await prisma.chatChannelMember.upsert({
    where: { channelId_userId: { channelId: req.params.id, userId: req.userId } },
    create: { channelId: req.params.id, userId: req.userId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });
  res.json({ ok: true });
});

const withThreads = async <T extends { id: string }>(rows: T[]) => {
  const counts = await prisma.chatMessage.groupBy({ by: ['parentId'], where: { parentId: { in: rows.map((r) => r.id) } }, _count: { _all: true }, _max: { createdAt: true } });
  return rows.map((r) => {
    const c = counts.find((x) => x.parentId === r.id);
    return { ...r, replyCount: c?._count._all ?? 0, lastReplyAt: c?._max.createdAt ?? null };
  });
};

router.get('/chat/channels/:id/messages', async (req, res) => {
  await authorize(req.userId, 'channel', req.params.id);
  const messages = await prisma.chatMessage.findMany({
    where: { channelId: req.params.id, parentId: null },
    include: { user: { select: userSelect } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  res.json((await withThreads(messages.reverse())).map(msgOut));
});

router.get('/chat/messages/:id/replies', async (req, res) => {
  await authorize(req.userId, 'message', req.params.id);
  const root = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id }, include: { user: { select: userSelect } } });
  const replies = await prisma.chatMessage.findMany({ where: { parentId: root.id }, include: { user: { select: userSelect } }, orderBy: { createdAt: 'asc' } });
  res.json({ root: msgOut(root), replies: replies.map(msgOut) });
});

router.post('/chat/channels/:id/messages', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'channel', req.params.id);
  const body = z.object({ body: z.string().default(''), parentId: z.string().nullable().optional(), attachments: z.array(attachmentSchema).max(10).default([]) }).parse(req.body);
  if (!body.body.replace(/<[^>]+>/g, '').trim() && !body.attachments.length) throw badRequest('Write a message or attach a file');
  let root: { id: string; userId: string } | null = null;
  if (body.parentId) {
    root = await prisma.chatMessage.findFirst({ where: { id: body.parentId, channelId: req.params.id }, select: { id: true, userId: true } });
    if (!root) throw badRequest('Invalid thread');
  }
  const msg = await prisma.chatMessage.create({
    data: { channelId: req.params.id, userId: req.userId, body: body.body, parentId: root?.id ?? null, attachments: JSON.stringify(body.attachments) },
    include: { user: { select: userSelect }, channel: { select: { name: true, type: true, members: { select: { userId: true } } } } },
  });
  const preview = htmlToText(body.body, 100) || `sent ${body.attachments.length} file(s)`;
  const where = msg.channel.type === 'dm' ? 'a direct message' : `#${msg.channel.name}`;
  await notifyUsers({ workspaceId, actorId: req.userId, type: 'chat_mention', text: `mentioned you in ${where}: "${preview}"`, userIds: await mentionIds(body.body) });
  if (msg.channel.type === 'dm')
    await notifyUsers({ workspaceId, actorId: req.userId, type: 'dm', text: `sent you a message: "${preview}"`, userIds: msg.channel.members.map((m) => m.userId) });
  if (root && root.userId !== req.userId)
    await notifyUsers({ workspaceId, actorId: req.userId, type: 'chat_reply', text: `replied in a thread in ${where}: "${preview}"`, userIds: [root.userId] });
  // Sending counts as reading.
  await prisma.chatChannelMember.upsert({
    where: { channelId_userId: { channelId: req.params.id, userId: req.userId } },
    create: { channelId: req.params.id, userId: req.userId, lastReadAt: new Date() },
    update: { lastReadAt: new Date() },
  });
  emitToWorkspace(workspaceId, 'chat:message', { channelId: req.params.id }, req.socketId);
  invalidate(workspaceId, [['messages', req.params.id], ['channels', workspaceId], ...(root ? [['thread', root.id]] : [])], req.socketId);
  const { channel: _c, ...rest } = msg;
  res.json(msgOut(rest));
});

router.patch('/chat/messages/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const { body } = z.object({ body: z.string().min(1) }).parse(req.body);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  if (m.userId !== req.userId) throw forbidden('You can only edit your own messages');
  const updated = await prisma.chatMessage.update({ where: { id: m.id }, data: { body } });
  invalidate(workspaceId, [['messages', m.channelId], ...(m.parentId ? [['thread', m.parentId]] : [])], req.socketId);
  res.json(msgOut(updated));
});

router.delete('/chat/messages/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  if (m.userId !== req.userId) throw forbidden('You can only delete your own messages');
  await prisma.chatMessage.delete({ where: { id: m.id } });
  invalidate(workspaceId, [['messages', m.channelId], ['channels', workspaceId], ...(m.parentId ? [['thread', m.parentId]] : [])], req.socketId);
  res.json({ ok: true });
});

router.post('/chat/messages/:id/reactions', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'message', req.params.id);
  const { emoji } = z.object({ emoji: z.string().min(1).max(16) }).parse(req.body);
  const m = await prisma.chatMessage.findUniqueOrThrow({ where: { id: req.params.id } });
  const reactions = toggleReaction(m.reactions, emoji, req.userId);
  await prisma.chatMessage.update({ where: { id: m.id }, data: { reactions: JSON.stringify(reactions) } });
  invalidate(workspaceId, [['messages', m.channelId], ...(m.parentId ? [['thread', m.parentId]] : [])], req.socketId);
  res.json({ reactions });
});

export default router;

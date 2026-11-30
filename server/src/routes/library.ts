/* Trash, Templates, custom task types and task merging. */
import { Router } from 'express';
import { z } from 'zod';
import { prisma, badRequest, forbidden, notFound, userSelect, parseJSON } from '../lib/core.js';
import { authorize, isAdminRole, requireMember, type EntityKind } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { broadcastTask, logActivity } from '../lib/tasks.js';
import { type AnySnap, countTasks, snapshotDoc, snapshotFolder, snapshotList, snapshotSpace, snapshotTasks, stripForTemplate, writeSnapshot } from '../lib/snapshot.js';
import { TRASH_DAYS, deleteTrashItems, restoreTrash, trashSummary } from '../lib/trash.js';

const router = Router();
const KINDS = ['task', 'list', 'folder', 'space', 'doc'] as const;
const everything = (ws: string) => [['bootstrap', ws], ['tasks'], ['home'], ['docs', ws], ['trash', ws], ['templates', ws]];

/* ----------------------------- Trash ----------------------------- */

router.get('/trash', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId, { notGuest: true });
  // Admins see everything; members see what they deleted themselves.
  const items = await prisma.trashItem.findMany({
    where: { workspaceId, ...(isAdminRole(me.role) ? {} : { deletedById: req.userId }) },
    orderBy: { deletedAt: 'desc' },
    take: 500,
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(items.map((i) => i.deletedById).filter(Boolean) as string[])] } }, select: userSelect });
  res.json(
    items.map(({ data, ...i }) => ({
      ...i,
      ...trashSummary({ data }),
      deletedBy: users.find((u) => u.id === i.deletedById) ?? null,
      expiresAt: new Date(i.deletedAt.getTime() + TRASH_DAYS * 86400000),
    })),
  );
});

async function trashItemFor(userId: string, id: string) {
  const item = await prisma.trashItem.findUnique({ where: { id }, select: { id: true, workspaceId: true, deletedById: true } });
  if (!item) throw notFound('Trash item');
  const me = await requireMember(userId, item.workspaceId, { notGuest: true });
  if (!isAdminRole(me.role) && item.deletedById !== userId) throw forbidden('Only admins or the person who deleted it can do this');
  return item;
}

router.post('/trash/:id/restore', async (req, res) => {
  const item = await trashItemFor(req.userId, req.params.id);
  const restored = await restoreTrash(item.id, req.userId);
  invalidate(item.workspaceId, everything(item.workspaceId), req.socketId);
  res.json(restored);
});

router.delete('/trash/:id', async (req, res) => {
  const item = await trashItemFor(req.userId, req.params.id);
  await deleteTrashItems({ id: item.id });
  invalidate(item.workspaceId, [['trash', item.workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.delete('/trash', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId);
  if (!isAdminRole(me.role)) throw forbidden('Only admins can empty the Trash');
  const n = await deleteTrashItems({ workspaceId });
  invalidate(workspaceId, [['trash', workspaceId]], req.socketId);
  res.json({ deleted: n });
});

/* ----------------------------- Templates ----------------------------- */

const serializeTemplate = (t: { data: string; [k: string]: unknown }) => {
  const { data, ...rest } = t;
  const snap = parseJSON<AnySnap | null>(data, null);
  return { ...rest, tasks: snap ? countTasks(snap) : 0 };
};

router.get('/templates', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  const type = req.query.type ? String(req.query.type) : undefined;
  const rows = await prisma.template.findMany({ where: { workspaceId, ...(type ? { type } : {}) }, orderBy: { createdAt: 'desc' } });
  res.json(rows.map(serializeTemplate));
});

router.post('/templates', async (req, res) => {
  const body = z
    .object({
      type: z.enum(KINDS),
      sourceId: z.string(),
      name: z.string().trim().min(1).max(200),
      description: z.string().max(2000).default(''),
      includeDates: z.boolean().default(false),
      includeAssignees: z.boolean().default(false),
    })
    .parse(req.body);
  const workspaceId = await authorize(req.userId, body.type as EntityKind, body.sourceId);
  await requireMember(req.userId, workspaceId, { notGuest: true });
  const raw: AnySnap =
    body.type === 'task'
      ? { kind: 'task', data: await snapshotTasks([body.sourceId]) }
      : body.type === 'list'
        ? { kind: 'list', data: await snapshotList(body.sourceId) }
        : body.type === 'folder'
          ? { kind: 'folder', data: await snapshotFolder(body.sourceId) }
          : body.type === 'space'
            ? { kind: 'space', data: await snapshotSpace(body.sourceId) }
            : { kind: 'doc', data: await snapshotDoc(body.sourceId) };
  const snap = stripForTemplate(raw, { dates: body.includeDates, assignees: body.includeAssignees });
  const t = await prisma.template.create({
    data: { workspaceId, type: body.type, name: body.name, description: body.description, data: JSON.stringify(snap), creatorId: req.userId },
  });
  invalidate(workspaceId, [['templates', workspaceId]], req.socketId);
  res.json(serializeTemplate(t));
});

async function templateFor(userId: string, id: string, edit = false) {
  const t = await prisma.template.findUnique({ where: { id } });
  if (!t) throw notFound('Template');
  const me = await requireMember(userId, t.workspaceId);
  if (edit && !isAdminRole(me.role) && t.creatorId !== userId) throw forbidden('Only admins or the creator can change this template');
  return t;
}

router.patch('/templates/:id', async (req, res) => {
  const t = await templateFor(req.userId, req.params.id, true);
  const body = z.object({ name: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional() }).parse(req.body);
  const updated = await prisma.template.update({ where: { id: t.id }, data: body });
  invalidate(t.workspaceId, [['templates', t.workspaceId]], req.socketId);
  res.json(serializeTemplate(updated));
});

router.delete('/templates/:id', async (req, res) => {
  const t = await templateFor(req.userId, req.params.id, true);
  await prisma.template.delete({ where: { id: t.id } });
  invalidate(t.workspaceId, [['templates', t.workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.post('/templates/:id/apply', async (req, res) => {
  const t = await templateFor(req.userId, req.params.id);
  const body = z
    .object({
      listId: z.string().optional(),
      parentId: z.string().nullable().optional(),
      spaceId: z.string().optional(),
      folderId: z.string().nullable().optional(),
      docParentId: z.string().nullable().optional(),
      name: z.string().trim().min(1).max(300).optional(),
    })
    .parse(req.body);
  // Check the destination like any other write.
  if (t.type === 'task') {
    if (!body.listId) throw badRequest('Choose a List');
    await authorize(req.userId, 'list', body.listId);
    if (body.parentId) await authorize(req.userId, 'task', body.parentId);
  } else if (t.type === 'list' || t.type === 'folder') {
    if (!body.spaceId) throw badRequest('Choose a Space');
    await authorize(req.userId, 'space', body.spaceId, { manage: true });
  } else if (t.type === 'space') {
    await requireMember(req.userId, t.workspaceId, { notGuest: true });
  } else {
    await requireMember(req.userId, t.workspaceId, { notGuest: true });
    if (body.spaceId) await authorize(req.userId, 'space', body.spaceId);
  }
  const snap = parseJSON<AnySnap | null>(t.data, null);
  if (!snap) throw badRequest('This template is damaged');
  const result = await writeSnapshot(snap, body, { workspaceId: t.workspaceId, actorId: req.userId, keepIds: false });
  if (t.type === 'space' && snap.kind === 'space' && snap.data.space.private)
    await prisma.spaceMember.createMany({ data: [{ spaceId: result.id, userId: req.userId }], skipDuplicates: true });
  invalidate(t.workspaceId, everything(t.workspaceId), req.socketId);
  res.json({ id: result.id, type: t.type, tasks: result.ids.length });
});

/* ----------------------------- Task types ----------------------------- */

router.post('/task-types', async (req, res) => {
  const body = z
    .object({ workspaceId: z.string(), name: z.string().trim().min(1).max(40), icon: z.string().max(40).default('circle-dot'), color: z.string().max(20).default('#7B68EE'), milestone: z.boolean().default(false) })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const last = await prisma.taskType.findFirst({ where: { workspaceId: body.workspaceId }, orderBy: { order: 'desc' } });
  const t = await prisma.taskType.create({ data: { ...body, order: (last?.order ?? 0) + 1000 } });
  invalidate(body.workspaceId, [['bootstrap', body.workspaceId]], req.socketId);
  res.json(t);
});

async function taskTypeFor(userId: string, id: string) {
  const t = await prisma.taskType.findUnique({ where: { id } });
  if (!t) throw notFound('Task type');
  await requireMember(userId, t.workspaceId, { notGuest: true });
  return t;
}

router.patch('/task-types/:id', async (req, res) => {
  const t = await taskTypeFor(req.userId, req.params.id);
  const body = z
    .object({ name: z.string().trim().min(1).max(40).optional(), icon: z.string().max(40).optional(), color: z.string().max(20).optional(), milestone: z.boolean().optional(), order: z.number().optional() })
    .parse(req.body);
  const updated = await prisma.taskType.update({ where: { id: t.id }, data: body });
  invalidate(t.workspaceId, [['bootstrap', t.workspaceId], ['tasks']], req.socketId);
  res.json(updated);
});

router.delete('/task-types/:id', async (req, res) => {
  const t = await taskTypeFor(req.userId, req.params.id);
  await prisma.taskType.delete({ where: { id: t.id } }); // tasks fall back to plain "Task"
  invalidate(t.workspaceId, [['bootstrap', t.workspaceId], ['tasks']], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Merge tasks ----------------------------- */

/** Merge tasks into one: comments, files, time, checklists, subtasks, people and tags move over. */
router.post('/tasks/merge', async (req, res) => {
  const { targetId, sourceIds } = z.object({ targetId: z.string(), sourceIds: z.array(z.string()).min(1).max(50) }).parse(req.body);
  const workspaceId = await authorize(req.userId, 'task', targetId);
  const sources = [...new Set(sourceIds)].filter((id) => id !== targetId);
  for (const id of sources) if ((await authorize(req.userId, 'task', id)) !== workspaceId) throw badRequest('Tasks must be in the same workspace');
  const target = await prisma.task.findUniqueOrThrow({ where: { id: targetId } });
  // A source can't be an ancestor of the target (its subtree would swallow the target).
  for (let p = target.parentId, i = 0; p && i < 50; i++) {
    if (sources.includes(p)) throw badRequest('Can’t merge a task into one of its own subtasks');
    p = (await prisma.task.findUnique({ where: { id: p }, select: { parentId: true } }))?.parentId ?? null;
  }
  let description = target.description;
  const names: string[] = [];
  for (const id of sources) {
    const s = await prisma.task.findUniqueOrThrow({ where: { id }, include: { assignees: true, watchers: true, tags: true } });
    names.push(s.name);
    if (s.description.replace(/<[^>]+>/g, '').trim()) description += `<hr><p><em>Merged from “${s.name.replace(/</g, '&lt;')}”</em></p>${s.description}`;
    await prisma.$transaction([
      prisma.comment.updateMany({ where: { taskId: id }, data: { taskId: targetId } }),
      prisma.attachment.updateMany({ where: { taskId: id }, data: { taskId: targetId } }),
      prisma.timeEntry.updateMany({ where: { taskId: id }, data: { taskId: targetId } }),
      prisma.checklist.updateMany({ where: { taskId: id }, data: { taskId: targetId } }),
      prisma.task.updateMany({ where: { parentId: id }, data: { parentId: targetId, listId: target.listId } }),
      prisma.taskAssignee.createMany({ data: s.assignees.map((a) => ({ taskId: targetId, userId: a.userId })), skipDuplicates: true }),
      prisma.taskWatcher.createMany({ data: s.watchers.map((a) => ({ taskId: targetId, userId: a.userId })), skipDuplicates: true }),
      prisma.taskTag.createMany({ data: s.tags.map((a) => ({ taskId: targetId, tagId: a.tagId })), skipDuplicates: true }),
    ]);
    // Re-point relationships, dropping ones that would become self-links or duplicates.
    for (const d of await prisma.taskDependency.findMany({ where: { OR: [{ taskId: id }, { dependsOnId: id }] } })) {
      const a = d.taskId === id ? targetId : d.taskId;
      const b = d.dependsOnId === id ? targetId : d.dependsOnId;
      await prisma.taskDependency.delete({ where: { id: d.id } });
      if (a !== b) await prisma.taskDependency.createMany({ data: [{ taskId: a, dependsOnId: b, type: d.type }], skipDuplicates: true });
    }
    await prisma.task.delete({ where: { id } });
  }
  await prisma.task.update({ where: { id: targetId }, data: { description } });
  await logActivity(targetId, req.userId, 'merged', { names });
  broadcastTask(workspaceId, [targetId, ...sources], req.socketId, true);
  res.json({ ok: true, merged: names.length });
});

export default router;

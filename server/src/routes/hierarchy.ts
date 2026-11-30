import { Router } from 'express';
import { z } from 'zod';
import type { Status } from '@prisma/client';
import { prisma, badRequest, forbidden, userSelect } from '../lib/core.js';
import { authorize, isAdminRole, requireMember } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { remapStatus } from '../lib/tasks.js';
import { createSpace, DEFAULT_STATUSES } from './workspaces.js';

const router = Router();

const statusSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1),
  color: z.string(),
  type: z.enum(['open', 'active', 'done', 'closed']),
});

const refresh = (workspaceId: string, socketId?: string, tasks = false) =>
  invalidate(workspaceId, tasks ? [['bootstrap', workspaceId], ['tasks']] : [['bootstrap', workspaceId]], socketId);

/* ----------------------------- Spaces ----------------------------- */

router.post('/spaces', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      name: z.string().trim().min(1),
      color: z.string().optional(),
      icon: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      private: z.boolean().optional(),
      statuses: z.array(statusSchema).min(1).optional(),
    })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const space = await createSpace(body.workspaceId, body, body.statuses ?? DEFAULT_STATUSES);
  // The creator always keeps access to a private Space they make.
  if (space.private) await prisma.spaceMember.create({ data: { spaceId: space.id, userId: req.userId } });
  refresh(body.workspaceId, req.socketId);
  res.json(space);
});

router.patch('/spaces/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'space', req.params.id, { manage: true });
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      color: z.string().optional(),
      icon: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      private: z.boolean().optional(),
      order: z.number().optional(),
      archived: z.boolean().optional(),
    })
    .parse(req.body);
  if (body.private !== undefined) {
    const me = await requireMember(req.userId, ws);
    if (!isAdminRole(me.role)) throw forbidden('Only admins can change who can see a Space');
  }
  const space = await prisma.space.update({ where: { id: req.params.id }, data: body });
  refresh(ws, req.socketId, body.archived !== undefined);
  res.json(space);
});

router.delete('/spaces/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'space', req.params.id, { manage: true });
  await prisma.$transaction([
    prisma.task.deleteMany({ where: { list: { spaceId: req.params.id } } }),
    prisma.space.delete({ where: { id: req.params.id } }),
  ]);
  refresh(ws, req.socketId, true);
  res.json({ ok: true });
});

/* ----------------------------- Sharing ----------------------------- */

/** Who a Space is shared with (private Spaces: who can see it; any Space: which guests can). */
router.get('/spaces/:id/members', async (req, res) => {
  await authorize(req.userId, 'space', req.params.id);
  const rows = await prisma.spaceMember.findMany({ where: { spaceId: req.params.id }, include: { user: { select: userSelect } }, orderBy: { createdAt: 'asc' } });
  res.json(rows.map((r) => r.user));
});

router.put('/spaces/:id/members', async (req, res) => {
  const ws = await authorize(req.userId, 'space', req.params.id, { admin: true });
  const { userIds } = z.object({ userIds: z.array(z.string()).max(500) }).parse(req.body);
  const valid = await prisma.workspaceMember.findMany({ where: { workspaceId: ws, userId: { in: userIds } }, select: { userId: true } });
  const keep = valid.map((v) => v.userId);
  await prisma.$transaction([
    prisma.spaceMember.deleteMany({ where: { spaceId: req.params.id, userId: { notIn: keep } } }),
    prisma.spaceMember.createMany({ data: keep.map((userId) => ({ spaceId: req.params.id, userId })), skipDuplicates: true }),
  ]);
  invalidate(ws, [['bootstrap', ws], ['tasks'], ['space-members', req.params.id]], req.socketId);
  res.json({ ok: true, userIds: keep });
});

/** Replace a status set, remapping tasks that used removed statuses. */
async function replaceStatuses(
  existing: Status[],
  incoming: z.infer<typeof statusSchema>[],
  owner: { spaceId?: string; listId?: string },
) {
  if (!incoming.length) throw badRequest('At least one status is required');
  const keepIds = new Set(incoming.filter((s) => s.id).map((s) => s.id!));
  const removed = existing.filter((s) => !keepIds.has(s.id));
  const saved: Status[] = [];
  for (const [i, s] of incoming.entries()) {
    if (s.id && existing.some((e) => e.id === s.id)) {
      saved.push(
        await prisma.status.update({ where: { id: s.id }, data: { name: s.name, color: s.color, type: s.type, order: i } }),
      );
    } else {
      saved.push(await prisma.status.create({ data: { name: s.name, color: s.color, type: s.type, order: i, ...owner } }));
    }
  }
  for (const r of removed) {
    const target = remapStatus({ id: '', name: r.name, type: r.type }, saved);
    await prisma.task.updateMany({ where: { statusId: r.id }, data: { statusId: target.id } });
    await prisma.status.delete({ where: { id: r.id } });
  }
  return saved;
}

router.put('/spaces/:id/statuses', async (req, res) => {
  const ws = await authorize(req.userId, 'space', req.params.id, { manage: true });
  const { statuses } = z.object({ statuses: z.array(statusSchema) }).parse(req.body);
  const existing = await prisma.status.findMany({ where: { spaceId: req.params.id } });
  const saved = await replaceStatuses(existing, statuses, { spaceId: req.params.id });
  refresh(ws, req.socketId, true);
  res.json(saved);
});

/* Add a single status (Board "+ Add group"). */

const newStatusSchema = z.object({
  name: z.string().trim().min(1, 'Status name is required').max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid color'),
  type: z.enum(['open', 'active', 'done', 'closed']).default('active'),
});
const TYPE_RANK: Record<string, number> = { open: 0, active: 1, done: 2, closed: 3 };

/** Insert after the last status of the same (or an earlier) group, so "active" lands before done/closed. */
async function insertStatus(existing: Status[], input: z.infer<typeof newStatusSchema>, owner: { spaceId?: string; listId?: string }) {
  const name = input.name.toUpperCase();
  if (existing.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw badRequest(`Status "${name}" already exists`);
  const sorted = [...existing].sort((a, b) => a.order - b.order);
  const before = sorted.filter((s) => TYPE_RANK[s.type] <= TYPE_RANK[input.type]).pop();
  const after = before ? sorted[sorted.indexOf(before) + 1] : sorted[0];
  const order =
    before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after ? after.order - 1 : 0;
  return prisma.status.create({ data: { name, color: input.color, type: input.type, order, ...owner } });
}

router.post('/spaces/:id/statuses', async (req, res) => {
  const ws = await authorize(req.userId, 'space', req.params.id, { manage: true });
  const input = newStatusSchema.parse(req.body);
  const existing = await prisma.status.findMany({ where: { spaceId: req.params.id } });
  const status = await insertStatus(existing, input, { spaceId: req.params.id });
  refresh(ws, req.socketId);
  res.json(status);
});

router.post('/lists/:id/statuses', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id, { manage: true });
  const input = newStatusSchema.parse(req.body);
  const existing = await prisma.status.findMany({ where: { listId: req.params.id } });
  if (!existing.length) throw badRequest('This List uses its Space statuses — add the status to the Space instead');
  const status = await insertStatus(existing, input, { listId: req.params.id });
  refresh(ws, req.socketId);
  res.json(status);
});

/* ----------------------------- Folders ----------------------------- */

router.post('/folders', async (req, res) => {
  const body = z.object({ spaceId: z.string(), name: z.string().trim().min(1), color: z.string().nullable().optional() }).parse(req.body);
  const ws = await authorize(req.userId, 'space', body.spaceId, { manage: true });
  const last = await prisma.folder.findFirst({ where: { spaceId: body.spaceId }, orderBy: { order: 'desc' } });
  const folder = await prisma.folder.create({ data: { ...body, order: (last?.order ?? 0) + 1000 } });
  // A new folder starts with one list, like ClickUp.
  await prisma.list.create({ data: { spaceId: body.spaceId, folderId: folder.id, name: 'List', order: 1000 } });
  refresh(ws, req.socketId);
  res.json(folder);
});

router.patch('/folders/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'folder', req.params.id, { manage: true });
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      color: z.string().nullable().optional(),
      order: z.number().optional(),
      archived: z.boolean().optional(),
    })
    .parse(req.body);
  const folder = await prisma.folder.update({ where: { id: req.params.id }, data: body });
  refresh(ws, req.socketId, body.archived !== undefined);
  res.json(folder);
});

router.delete('/folders/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'folder', req.params.id, { manage: true });
  await prisma.$transaction([
    prisma.task.deleteMany({ where: { list: { folderId: req.params.id } } }),
    prisma.folder.delete({ where: { id: req.params.id } }),
  ]);
  refresh(ws, req.socketId, true);
  res.json({ ok: true });
});

/* ----------------------------- Lists ----------------------------- */

router.post('/lists', async (req, res) => {
  const body = z
    .object({
      spaceId: z.string(),
      folderId: z.string().nullable().optional(),
      name: z.string().trim().min(1),
      color: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
    })
    .parse(req.body);
  const ws = await authorize(req.userId, 'space', body.spaceId, { manage: true });
  if (body.folderId) {
    const f = await prisma.folder.findUnique({ where: { id: body.folderId } });
    if (!f || f.spaceId !== body.spaceId) throw badRequest('Folder does not belong to this space');
  }
  const last = await prisma.list.findFirst({
    where: { spaceId: body.spaceId, folderId: body.folderId ?? null },
    orderBy: { order: 'desc' },
  });
  const list = await prisma.list.create({ data: { ...body, folderId: body.folderId ?? null, order: (last?.order ?? 0) + 1000 } });
  refresh(ws, req.socketId);
  res.json(list);
});

router.patch('/lists/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id, { manage: true });
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      color: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      order: z.number().optional(),
      archived: z.boolean().optional(),
      folderId: z.string().nullable().optional(),
      spaceId: z.string().optional(),
    })
    .parse(req.body);
  const list = await prisma.list.findUniqueOrThrow({ where: { id: req.params.id }, include: { statuses: true } });
  const targetSpace = body.spaceId ?? list.spaceId;
  if (body.spaceId && body.spaceId !== list.spaceId) {
    const tws = await authorize(req.userId, 'space', body.spaceId, { manage: true });
    if (tws !== ws) throw badRequest('Cannot move a list across workspaces');
    if (!list.statuses.length) {
      // List inherits statuses: remap its tasks onto the new space's statuses.
      const target = await prisma.status.findMany({ where: { spaceId: body.spaceId }, orderBy: { order: 'asc' } });
      const tasks = await prisma.task.findMany({ where: { listId: list.id }, include: { status: true } });
      for (const t of tasks) {
        await prisma.task.update({ where: { id: t.id }, data: { statusId: remapStatus(t.status, target).id } });
      }
    }
    if (body.folderId === undefined) body.folderId = null;
  }
  if (body.folderId) {
    const f = await prisma.folder.findUnique({ where: { id: body.folderId } });
    if (!f || f.spaceId !== targetSpace) throw badRequest('Folder does not belong to this space');
  }
  const updated = await prisma.list.update({ where: { id: req.params.id }, data: body });
  refresh(ws, req.socketId, body.archived !== undefined || body.spaceId !== undefined);
  res.json(updated);
});

router.delete('/lists/:id', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id, { manage: true });
  await prisma.$transaction([
    prisma.task.deleteMany({ where: { listId: req.params.id } }),
    prisma.list.delete({ where: { id: req.params.id } }),
  ]);
  refresh(ws, req.socketId, true);
  res.json({ ok: true });
});

/** statuses: null → inherit from space; array → custom status set for this list. */
router.put('/lists/:id/statuses', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id, { manage: true });
  const { statuses } = z.object({ statuses: z.array(statusSchema).nullable() }).parse(req.body);
  const list = await prisma.list.findUniqueOrThrow({ where: { id: req.params.id }, include: { statuses: true } });
  const spaceStatuses = await prisma.status.findMany({ where: { spaceId: list.spaceId }, orderBy: { order: 'asc' } });
  const tasks = await prisma.task.findMany({ where: { listId: list.id }, include: { status: true } });

  if (statuses === null) {
    for (const t of tasks) {
      await prisma.task.update({ where: { id: t.id }, data: { statusId: remapStatus(t.status, spaceStatuses).id } });
    }
    await prisma.status.deleteMany({ where: { listId: list.id } });
  } else if (!list.statuses.length) {
    // Switching from inherited to custom: create the set, then move tasks over.
    const created: Status[] = [];
    for (const [i, s] of statuses.entries()) {
      created.push(await prisma.status.create({ data: { name: s.name, color: s.color, type: s.type, order: i, listId: list.id } }));
    }
    for (const t of tasks) {
      await prisma.task.update({ where: { id: t.id }, data: { statusId: remapStatus({ ...t.status, id: '' }, created).id } });
    }
  } else {
    await replaceStatuses(list.statuses, statuses, { listId: list.id });
  }
  refresh(ws, req.socketId, true);
  res.json({ ok: true });
});

export default router;

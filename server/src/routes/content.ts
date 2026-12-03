import type { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { trashDoc } from '../lib/trash.js';
import { snapshotDocVersion } from './sharing.js';
import { resetCollab } from '../lib/collab.js';
import { z } from 'zod';
import { prisma, userSelect, parseJSON, badRequest, toDate, notFound } from '../lib/core.js';
import { authorize, requireMember, workspaceOf, docScope } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';

/** Views, tags, custom fields, favorites, docs, dashboards and goals. */
const router = Router();

/* ----------------------------- Views ----------------------------- */

export const DEFAULT_VIEW_CONFIG = {
  groupBy: 'status',
  subtasks: 'collapsed',
  showClosed: true,
  columns: ['assignees', 'dueDate', 'priority'],
  filters: [],
  filterMatch: 'all',
  sort: null,
};

const parentKinds = ['workspace', 'space', 'folder', 'list'] as const;
type ParentKind = (typeof parentKinds)[number];

const serializeView = (v: { config: string; ownerId?: string | null }) => ({ ...v, private: !!v.ownerId, config: { ...DEFAULT_VIEW_CONFIG, ...parseJSON(v.config, {}) } });

/** A private view is visible to its owner only; to everyone else it doesn't exist. */
async function viewFor(userId: string, id: string) {
  const v = await prisma.view.findUnique({ where: { id } });
  if (!v || (v.ownerId && v.ownerId !== userId)) throw notFound('View');
  return v;
}

router.get('/views', async (req, res) => {
  const parentType = String(req.query.parentType) as ParentKind;
  const parentId = String(req.query.parentId);
  if (!parentKinds.includes(parentType)) throw badRequest('Invalid parentType');
  const workspaceId = await authorize(req.userId, parentType, parentId);
  const mineOrShared = { parentType, parentId, OR: [{ ownerId: null }, { ownerId: req.userId }] };
  let views = await prisma.view.findMany({ where: mineOrShared, orderBy: { order: 'asc' } });
  if (!views.some((v) => !v.ownerId)) {
    const defaults = [
      { name: 'List', type: 'list' },
      { name: 'Board', type: 'board' },
      { name: 'Calendar', type: 'calendar' },
    ];
    for (const [i, d] of defaults.entries()) {
      await prisma.view.create({
        data: { ...d, workspaceId, parentType, parentId, order: i * 1000, config: JSON.stringify(DEFAULT_VIEW_CONFIG) },
      });
    }
    views = await prisma.view.findMany({ where: mineOrShared, orderBy: { order: 'asc' } });
  }
  res.json(views.map(serializeView));
});

router.post('/views', async (req, res) => {
  const body = z
    .object({
      parentType: z.enum(parentKinds),
      parentId: z.string(),
      name: z.string().trim().min(1),
      type: z.enum(['list', 'board', 'calendar', 'gantt', 'table', 'workload', 'activity', 'team', 'timeline', 'mindmap', 'form', 'embed', 'map']),
      config: z.record(z.unknown()).optional(),
      /** Private view: only its creator sees it (anyone with access may make one). */
      private: z.boolean().optional(),
    })
    .parse(req.body);
  const { private: isPrivate, ...fields } = body;
  const workspaceId = await authorize(req.userId, body.parentType, body.parentId, isPrivate ? {} : { manage: true });
  const last = await prisma.view.findFirst({
    where: { parentType: body.parentType, parentId: body.parentId },
    orderBy: { order: 'desc' },
  });
  const view = await prisma.view.create({
    data: {
      ...fields,
      workspaceId,
      ownerId: isPrivate ? req.userId : null,
      order: (last?.order ?? 0) + 1000,
      config: JSON.stringify({ ...DEFAULT_VIEW_CONFIG, ...(body.config ?? {}) }),
    },
  });
  if (!isPrivate) invalidate(workspaceId, [['views', body.parentType, body.parentId]], req.socketId);
  res.json(serializeView(view));
});

router.patch('/views/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'view', req.params.id);
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      config: z.record(z.unknown()).optional(),
      order: z.number().optional(),
      private: z.boolean().optional(),
      isDefault: z.boolean().optional(),
    })
    .parse(req.body);
  const existing = await viewFor(req.userId, req.params.id);
  const data: Prisma.ViewUpdateInput = {
    name: body.name,
    order: body.order,
    config: body.config ? JSON.stringify({ ...parseJSON(existing.config, {}), ...body.config }) : undefined,
  };
  const manage = () => authorize(req.userId, existing.parentType as ParentKind, existing.parentId, { manage: true });
  if (body.private !== undefined && body.private !== !!existing.ownerId) {
    await manage(); // taking a view away from everyone, or giving one to everyone
    if (body.private) {
      const shared = await prisma.view.count({ where: { parentType: existing.parentType, parentId: existing.parentId, ownerId: null } });
      if (shared <= 1) throw badRequest('Keep at least one view everyone can see');
      Object.assign(data, { ownerId: req.userId, isDefault: false, publicToken: null });
    } else data.ownerId = null;
  }
  if (body.isDefault !== undefined) {
    await manage();
    if (body.isDefault && (existing.ownerId || body.private)) throw badRequest('A private view cannot be the default view');
    if (body.isDefault) await prisma.view.updateMany({ where: { parentType: existing.parentType, parentId: existing.parentId, isDefault: true }, data: { isDefault: false } });
    data.isDefault = body.isDefault;
  }
  const view = await prisma.view.update({ where: { id: existing.id }, data });
  invalidate(workspaceId, [['views', view.parentType, view.parentId]], req.socketId);
  res.json(serializeView(view));
});

/** Read-only public link to a view (List/Board style page, no sign-in). */
router.post('/views/:id/share', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'view', req.params.id);
  const v = await viewFor(req.userId, req.params.id);
  await authorize(req.userId, v.parentType as ParentKind, v.parentId, { manage: true });
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  if (enabled && v.ownerId) throw badRequest('Make the view visible to everyone before sharing it publicly');
  if (enabled && v.parentType === 'workspace') throw badRequest('Share a Space, Folder or List view instead of Everything');
  const view = await prisma.view.update({ where: { id: v.id }, data: { publicToken: enabled ? randomBytes(18).toString('base64url') : null } });
  invalidate(workspaceId, [['views', view.parentType, view.parentId]], req.socketId);
  res.json(serializeView(view));
});

router.delete('/views/:id', async (req, res) => {
  const v = await viewFor(req.userId, req.params.id);
  // Your own private views are yours to delete; shared ones need manage rights.
  const workspaceId = await authorize(req.userId, 'view', req.params.id, v.ownerId ? {} : { manage: true });
  const count = v.ownerId ? 2 : await prisma.view.count({ where: { parentType: v.parentType, parentId: v.parentId, ownerId: null } });
  if (count <= 1) throw badRequest('A location needs at least one view');
  await prisma.view.delete({ where: { id: v.id } });
  invalidate(workspaceId, [['views', v.parentType, v.parentId]], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Tags ----------------------------- */

router.post('/tags', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), name: z.string().trim().min(1), color: z.string() }).parse(req.body);
  await requireMember(req.userId, body.workspaceId);
  const tag = await prisma.tag.create({ data: { ...body, name: body.name.toLowerCase() } });
  invalidate(body.workspaceId, [['bootstrap', body.workspaceId]], req.socketId);
  res.json(tag);
});

router.patch('/tags/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'tag', req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), color: z.string().optional() }).parse(req.body);
  const tag = await prisma.tag.update({ where: { id: req.params.id }, data: body });
  invalidate(workspaceId, [['bootstrap', workspaceId], ['tasks']], req.socketId);
  res.json(tag);
});

router.delete('/tags/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'tag', req.params.id);
  await prisma.tag.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['bootstrap', workspaceId], ['tasks']], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Custom fields ----------------------------- */

const fieldTypes = ['text', 'number', 'dropdown', 'labels', 'date', 'checkbox', 'url', 'email', 'currency', 'rating', 'progress', 'people', 'phone', 'location', 'formula', 'relationship', 'voting'] as const;

router.post('/custom-fields', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      spaceId: z.string().nullable().optional(),
      listId: z.string().nullable().optional(),
      name: z.string().trim().min(1),
      type: z.enum(fieldTypes),
      config: z.record(z.unknown()).default({}),
    })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const last = await prisma.customField.findFirst({ where: { workspaceId: body.workspaceId }, orderBy: { order: 'desc' } });
  const field = await prisma.customField.create({
    data: { ...body, config: JSON.stringify(body.config), order: (last?.order ?? 0) + 1000 },
  });
  invalidate(body.workspaceId, [['bootstrap', body.workspaceId]], req.socketId);
  res.json({ ...field, config: body.config });
});

router.patch('/custom-fields/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'customField', req.params.id, { manage: true });
  const body = z
    .object({ name: z.string().trim().min(1).optional(), config: z.record(z.unknown()).optional(), order: z.number().optional() })
    .parse(req.body);
  const field = await prisma.customField.update({
    where: { id: req.params.id },
    data: { name: body.name, order: body.order, config: body.config ? JSON.stringify(body.config) : undefined },
  });
  invalidate(workspaceId, [['bootstrap', workspaceId], ['tasks']], req.socketId);
  res.json({ ...field, config: parseJSON(field.config, {}) });
});

router.delete('/custom-fields/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'customField', req.params.id, { manage: true });
  await prisma.customField.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['bootstrap', workspaceId], ['tasks']], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Favorites ----------------------------- */

router.post('/favorites', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      type: z.enum(['space', 'folder', 'list', 'doc', 'dashboard', 'task', 'goal']),
      entityId: z.string(),
    })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId);
  const fav = await prisma.favorite.upsert({
    where: { userId_type_entityId: { userId: req.userId, type: body.type, entityId: body.entityId } },
    create: { ...body, userId: req.userId, order: Date.now() },
    update: {},
  });
  res.json(fav);
});

router.delete('/favorites/:id', async (req, res) => {
  await prisma.favorite.deleteMany({ where: { id: req.params.id, userId: req.userId } });
  res.json({ ok: true });
});

/* ----------------------------- Docs ----------------------------- */

router.get('/docs', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId);
  const docs = await prisma.doc.findMany({
    where: { workspaceId, archived: false, ...(await docScope(req.userId, workspaceId, me.role)) },
    select: {
      id: true,
      title: true,
      icon: true,
      spaceId: true,
      parentId: true,
      order: true,
      createdAt: true,
      updatedAt: true,
      creator: { select: userSelect },
      space: { select: { id: true, name: true, color: true } },
    },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  });
  res.json(docs);
});

router.post('/docs', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      spaceId: z.string().nullable().optional(),
      parentId: z.string().nullable().optional(),
      title: z.string().default('Untitled'),
      content: z.string().default(''),
      icon: z.string().nullable().optional(),
    })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const doc = await prisma.doc.create({ data: { ...body, creatorId: req.userId, order: Date.now() } });
  invalidate(body.workspaceId, [['docs', body.workspaceId]], req.socketId);
  res.json(doc);
});

router.get('/docs/:id', async (req, res) => {
  await authorize(req.userId, 'doc', req.params.id);
  const doc = await prisma.doc.findUnique({
    where: { id: req.params.id },
    omit: { ydoc: true },
    include: {
      creator: { select: userSelect },
      space: { select: { id: true, name: true, color: true } },
      parent: { select: { id: true, title: true } },
    },
  });
  if (!doc) throw notFound('Doc');
  res.json(doc);
});

router.patch('/docs/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'doc', req.params.id);
  const body = z
    .object({
      title: z.string().optional(),
      content: z.string().optional(),
      icon: z.string().nullable().optional(),
      spaceId: z.string().nullable().optional(),
      parentId: z.string().nullable().optional(),
      archived: z.boolean().optional(),
      order: z.number().optional(),
    })
    .parse(req.body);
  if (body.parentId === req.params.id) throw badRequest('A page cannot be its own parent');
  if (body.content !== undefined || body.title !== undefined) await snapshotDocVersion(req.params.id, req.userId);
  const doc = await prisma.doc.update({ where: { id: req.params.id }, data: body, omit: { ydoc: true } });
  // Live editors save with x-renwu-collab; any other content write replaces the shared state.
  if (body.content !== undefined && !req.header('x-renwu-collab')) await resetCollab('doc', doc.id);
  const keys = [['docs', workspaceId]];
  if (body.content !== undefined || body.title !== undefined) keys.push(['doc', doc.id]);
  invalidate(workspaceId, keys, req.socketId);
  res.json(doc);
});

router.delete('/docs/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'doc', req.params.id);
  await trashDoc(req.params.id, req.userId, workspaceId);
  invalidate(workspaceId, [['docs', workspaceId], ['trash', workspaceId]], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Dashboards ----------------------------- */

const widgetOut = <T extends { config: string }>(w: T) => ({ ...w, config: parseJSON(w.config, {}) });

router.get('/dashboards', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId, { notGuest: true });
  const list = await prisma.dashboard.findMany({
    where: { workspaceId },
    include: { creator: { select: userSelect }, _count: { select: { widgets: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json(list);
});

router.post('/dashboards', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), name: z.string().trim().min(1), template: z.boolean().default(true) }).parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const d = await prisma.dashboard.create({ data: { workspaceId: body.workspaceId, name: body.name, creatorId: req.userId } });
  if (body.template) {
    const widgets = [
      { type: 'stat', title: 'Total tasks', size: 3, config: { metric: 'total' } },
      { type: 'stat', title: 'In progress', size: 3, config: { metric: 'active' } },
      { type: 'stat', title: 'Completed', size: 3, config: { metric: 'done' } },
      { type: 'stat', title: 'Overdue', size: 3, config: { metric: 'overdue' } },
      { type: 'status_pie', title: 'Tasks by status', size: 6, config: {} },
      { type: 'assignee_bar', title: 'Workload by assignee', size: 6, config: {} },
    ];
    for (const [i, w] of widgets.entries()) {
      await prisma.widget.create({ data: { ...w, dashboardId: d.id, order: i * 1000, config: JSON.stringify(w.config) } });
    }
  }
  invalidate(body.workspaceId, [['dashboards', body.workspaceId]], req.socketId);
  res.json(d);
});

router.get('/dashboards/:id', async (req, res) => {
  await authorize(req.userId, 'dashboard', req.params.id);
  const d = await prisma.dashboard.findUniqueOrThrow({
    where: { id: req.params.id },
    include: { widgets: { orderBy: { order: 'asc' } }, creator: { select: userSelect } },
  });
  res.json({ ...d, widgets: d.widgets.map(widgetOut) });
});

router.patch('/dashboards/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'dashboard', req.params.id);
  const body = z.object({ name: z.string().trim().min(1) }).parse(req.body);
  const d = await prisma.dashboard.update({ where: { id: req.params.id }, data: body });
  invalidate(workspaceId, [['dashboards', workspaceId], ['dashboard', d.id]], req.socketId);
  res.json(d);
});

router.delete('/dashboards/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'dashboard', req.params.id);
  await prisma.dashboard.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['dashboards', workspaceId]], req.socketId);
  res.json({ ok: true });
});

router.post('/dashboards/:id/widgets', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'dashboard', req.params.id);
  const body = z
    .object({
      type: z.string(),
      title: z.string().trim().min(1),
      size: z.number().int().min(3).max(12).default(6),
      config: z.record(z.unknown()).default({}),
    })
    .parse(req.body);
  const last = await prisma.widget.findFirst({ where: { dashboardId: req.params.id }, orderBy: { order: 'desc' } });
  const w = await prisma.widget.create({
    data: { ...body, dashboardId: req.params.id, config: JSON.stringify(body.config), order: (last?.order ?? 0) + 1000 },
  });
  invalidate(workspaceId, [['dashboard', req.params.id]], req.socketId);
  res.json(widgetOut(w));
});

router.patch('/widgets/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'widget', req.params.id);
  const body = z
    .object({
      title: z.string().trim().min(1).optional(),
      size: z.number().int().min(3).max(12).optional(),
      order: z.number().optional(),
      config: z.record(z.unknown()).optional(),
    })
    .parse(req.body);
  const w = await prisma.widget.update({
    where: { id: req.params.id },
    data: { ...body, config: body.config ? JSON.stringify(body.config) : undefined },
  });
  invalidate(workspaceId, [['dashboard', w.dashboardId]], req.socketId);
  res.json(widgetOut(w));
});

router.delete('/widgets/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'widget', req.params.id);
  const w = await prisma.widget.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['dashboard', w.dashboardId]], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Goals ----------------------------- */

async function goalProgress(goalId: string) {
  const targets = await prisma.goalTarget.findMany({ where: { goalId }, orderBy: { order: 'asc' } });
  const out = [];
  for (const t of targets) {
    let current = t.currentValue;
    let targetValue = t.targetValue;
    let startValue = t.startValue;
    if (t.type === 'task' && t.listId) {
      const [total, done] = await Promise.all([
        prisma.task.count({ where: { listId: t.listId, archived: false, parentId: null } }),
        prisma.task.count({
          where: { listId: t.listId, archived: false, parentId: null, status: { type: { in: ['done', 'closed'] } } },
        }),
      ]);
      current = done;
      targetValue = total;
      startValue = 0;
    }
    const span = targetValue - startValue;
    const progress = t.type === 'boolean' ? (current >= 1 ? 1 : 0) : span === 0 ? (current >= targetValue ? 1 : 0) : (current - startValue) / span;
    out.push({ ...t, currentValue: current, targetValue, startValue, progress: Math.max(0, Math.min(1, progress)) });
  }
  const progress = out.length ? out.reduce((s, t) => s + t.progress, 0) / out.length : 0;
  return { targets: out, progress };
}

router.get('/goals', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId, { notGuest: true });
  const goals = await prisma.goal.findMany({
    where: { workspaceId },
    include: { owner: { select: userSelect } },
    orderBy: { createdAt: 'asc' },
  });
  const out = [];
  for (const g of goals) out.push({ ...g, ...(await goalProgress(g.id)) });
  res.json(out);
});

router.get('/goals/:id', async (req, res) => {
  await authorize(req.userId, 'goal', req.params.id);
  const g = await prisma.goal.findUniqueOrThrow({ where: { id: req.params.id }, include: { owner: { select: userSelect } } });
  res.json({ ...g, ...(await goalProgress(g.id)) });
});

router.post('/goals', async (req, res) => {
  const body = z
    .object({
      workspaceId: z.string(),
      name: z.string().trim().min(1),
      description: z.string().default(''),
      color: z.string().default('#7B68EE'),
      folder: z.string().nullable().optional(),
      dueDate: z.string().nullable().optional(),
      ownerId: z.string().optional(),
    })
    .parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  const g = await prisma.goal.create({
    data: { ...body, dueDate: toDate(body.dueDate) ?? null, ownerId: body.ownerId ?? req.userId },
  });
  invalidate(body.workspaceId, [['goals', body.workspaceId]], req.socketId);
  res.json(g);
});

router.patch('/goals/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'goal', req.params.id);
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      description: z.string().optional(),
      color: z.string().optional(),
      folder: z.string().nullable().optional(),
      dueDate: z.string().nullable().optional(),
      ownerId: z.string().optional(),
    })
    .parse(req.body);
  const g = await prisma.goal.update({
    where: { id: req.params.id },
    data: { ...body, dueDate: toDate(body.dueDate) },
  });
  invalidate(workspaceId, [['goals', workspaceId], ['goal', g.id]], req.socketId);
  res.json(g);
});

router.delete('/goals/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'goal', req.params.id);
  await prisma.goal.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['goals', workspaceId]], req.socketId);
  res.json({ ok: true });
});

const targetSchema = z.object({
  name: z.string().trim().min(1),
  type: z.enum(['number', 'currency', 'boolean', 'task']),
  startValue: z.number().default(0),
  targetValue: z.number().default(1),
  currentValue: z.number().default(0),
  unit: z.string().nullable().optional(),
  listId: z.string().nullable().optional(),
});

router.post('/goals/:id/targets', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'goal', req.params.id);
  const body = targetSchema.parse(req.body);
  if (body.type === 'task' && !body.listId) throw badRequest('Task targets need a list');
  if (body.listId && (await workspaceOf('list', body.listId)) !== workspaceId) throw badRequest('Invalid list');
  const t = await prisma.goalTarget.create({ data: { ...body, goalId: req.params.id, order: Date.now() } });
  invalidate(workspaceId, [['goals', workspaceId], ['goal', req.params.id]], req.socketId);
  res.json(t);
});

router.patch('/targets/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'target', req.params.id);
  const body = targetSchema.partial().parse(req.body);
  const t = await prisma.goalTarget.update({ where: { id: req.params.id }, data: body });
  invalidate(workspaceId, [['goals', workspaceId], ['goal', t.goalId]], req.socketId);
  res.json(t);
});

router.delete('/targets/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'target', req.params.id);
  const t = await prisma.goalTarget.delete({ where: { id: req.params.id } });
  invalidate(workspaceId, [['goals', workspaceId], ['goal', t.goalId]], req.socketId);
  res.json({ ok: true });
});

export default router;

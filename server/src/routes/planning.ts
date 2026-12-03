/* Sprints, CSV import and per-assignee estimates. */
import { Router } from 'express';
import { statusIntervals, totalsFor } from '../lib/statusTime.js';
import { z } from 'zod';
import { prisma, badRequest, notFound, toDate } from '../lib/core.js';
import { authorize, listScope, requireMember } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { addWatchers, applyTaskPatch, broadcastTask, effectiveStatuses, isDoneType, logActivity } from '../lib/tasks.js';

const router = Router();
const DAY = 86400000;
const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const atStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
const atEnd = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 0);

/* ----------------------------- Sprints ----------------------------- */

/** Create the next sprint List in a Sprint folder (starts the day after the previous one ends). */
export async function createNextSprint(folderId: string, days = 14) {
  const folder = await prisma.folder.findUnique({ where: { id: folderId }, include: { lists: { orderBy: { order: 'asc' } } } });
  if (!folder) throw notFound('Folder');
  const sprints = folder.lists.filter((l) => l.sprintStart && l.sprintEnd);
  const last = sprints[sprints.length - 1];
  const start = last?.sprintEnd ? atStart(new Date(last.sprintEnd.getTime() + DAY)) : atStart(new Date());
  const end = atEnd(new Date(start.getTime() + (days - 1) * DAY));
  const n = sprints.length + 1;
  return prisma.list.create({
    data: {
      spaceId: folder.spaceId,
      folderId: folder.id,
      name: `Sprint ${n} (${fmt(start)} – ${fmt(end)})`,
      order: (folder.lists[folder.lists.length - 1]?.order ?? 0) + 1000,
      sprintStart: start,
      sprintEnd: end,
    },
  });
}

router.post('/sprint-folders', async (req, res) => {
  const body = z.object({ spaceId: z.string(), name: z.string().trim().min(1).max(120).default('Sprints'), days: z.number().int().min(1).max(90).default(14) }).parse(req.body);
  const ws = await authorize(req.userId, 'space', body.spaceId, { manage: true });
  const last = await prisma.folder.findFirst({ where: { spaceId: body.spaceId }, orderBy: { order: 'desc' } });
  const folder = await prisma.folder.create({ data: { spaceId: body.spaceId, name: body.name, sprint: true, order: (last?.order ?? 0) + 1000 } });
  const list = await createNextSprint(folder.id, body.days);
  invalidate(ws, [['bootstrap', ws]], req.socketId);
  res.json({ folder, list });
});

router.post('/folders/:id/sprints', async (req, res) => {
  const ws = await authorize(req.userId, 'folder', req.params.id, { manage: true });
  const { days } = z.object({ days: z.number().int().min(1).max(90).optional() }).parse(req.body ?? {});
  const folder = await prisma.folder.findUniqueOrThrow({ where: { id: req.params.id }, include: { lists: true } });
  if (!folder.sprint) await prisma.folder.update({ where: { id: folder.id }, data: { sprint: true } });
  // Default length: same as the previous sprint.
  const prev = folder.lists.filter((l) => l.sprintStart && l.sprintEnd).sort((a, b) => a.sprintStart!.getTime() - b.sprintStart!.getTime()).pop();
  const len = days ?? (prev ? Math.round((prev.sprintEnd!.getTime() - prev.sprintStart!.getTime()) / DAY) + 1 : 14);
  const list = await createNextSprint(folder.id, len);
  invalidate(ws, [['bootstrap', ws]], req.socketId);
  res.json(list);
});

/** Close a sprint: unfinished tasks roll over to the next sprint (created if needed). */
router.post('/lists/:id/complete-sprint', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id, { manage: true });
  const list = await prisma.list.findUniqueOrThrow({ where: { id: req.params.id } });
  if (!list.folderId || !list.sprintStart) throw badRequest('This List is not a sprint');
  let next = await prisma.list.findFirst({ where: { folderId: list.folderId, sprintStart: { gt: list.sprintStart }, archived: false }, orderBy: { sprintStart: 'asc' } });
  if (!next) next = await createNextSprint(list.folderId, list.sprintEnd ? Math.round((list.sprintEnd.getTime() - list.sprintStart.getTime()) / DAY) + 1 : 14);
  const open = await prisma.task.findMany({ where: { listId: list.id, parentId: null, archived: false }, include: { status: true } });
  const moving = open.filter((t) => !isDoneType(t.status.type));
  for (const t of moving) await applyTaskPatch(t.id, { listId: next.id }, req.userId);
  await prisma.list.update({ where: { id: list.id }, data: { sprintEnd: list.sprintEnd && list.sprintEnd < new Date() ? list.sprintEnd : atEnd(new Date()) } });
  invalidate(ws, [['bootstrap', ws], ['tasks']], req.socketId);
  res.json({ moved: moving.length, nextListId: next.id, nextName: next.name });
});

/* ----------------------------- CSV import ----------------------------- */

const rowSchema = z.object({
  name: z.string().trim().min(1).max(500),
  description: z.string().max(20000).optional(),
  status: z.string().max(60).optional(),
  priority: z.union([z.number(), z.string()]).optional(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  assignees: z.array(z.string()).max(20).optional(), // emails or names
  tags: z.array(z.string()).max(20).optional(),
  timeEstimate: z.number().optional(), // minutes
  points: z.number().optional(),
  fields: z.record(z.unknown()).optional(),
});

const PRIO: Record<string, number> = { urgent: 1, high: 2, normal: 3, low: 4, '1': 1, '2': 2, '3': 3, '4': 4 };
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

router.post('/lists/:id/import', async (req, res) => {
  const ws = await authorize(req.userId, 'list', req.params.id);
  const { rows } = z.object({ rows: z.array(rowSchema).min(1).max(2000) }).parse(req.body);
  const statuses = await effectiveStatuses(req.params.id);
  const members = await prisma.workspaceMember.findMany({ where: { workspaceId: ws }, include: { user: { select: { id: true, email: true, name: true } } } });
  const findUser = (s: string) => {
    const k = s.trim().toLowerCase();
    return members.find((m) => m.user.email.toLowerCase() === k || m.user.name.toLowerCase() === k)?.user.id;
  };
  const tags = new Map((await prisma.tag.findMany({ where: { workspaceId: ws } })).map((t) => [t.name.toLowerCase(), t.id]));
  const fields = new Set((await prisma.customField.findMany({ where: { workspaceId: ws }, select: { id: true } })).map((f) => f.id));
  const wsRow = await prisma.workspace.update({ where: { id: ws }, data: { taskSeq: { increment: rows.length } } });
  let seq = wsRow.taskSeq - rows.length;
  let created = 0;
  for (const [i, r] of rows.entries()) {
    const status = (r.status && statuses.find((s) => s.name.toLowerCase() === r.status!.trim().toLowerCase())) || statuses.find((s) => s.type === 'open') || statuses[0];
    const tagIds: string[] = [];
    for (const name of r.tags ?? []) {
      const k = name.trim().toLowerCase().slice(0, 60);
      if (!k) continue;
      if (!tags.has(k)) tags.set(k, (await prisma.tag.create({ data: { workspaceId: ws, name: k, color: '#7B68EE' } })).id);
      tagIds.push(tags.get(k)!);
    }
    const assigneeIds = [...new Set((r.assignees ?? []).map(findUser).filter(Boolean) as string[])];
    const task = await prisma.task.create({
      data: {
        seq: ++seq,
        workspaceId: ws,
        listId: req.params.id,
        name: r.name,
        description: r.description ? `<p>${esc(r.description).replace(/\n/g, '<br>')}</p>` : '',
        statusId: status.id,
        priority: r.priority !== undefined && r.priority !== '' ? (PRIO[String(r.priority).trim().toLowerCase()] ?? null) : null,
        startDate: r.startDate ? toDate(r.startDate) : null,
        dueDate: r.dueDate ? toDate(r.dueDate) : null,
        timeEstimate: r.timeEstimate ? Math.round(r.timeEstimate) : null,
        points: r.points ?? null,
        creatorId: req.userId,
        order: Date.now() + i,
        closedAt: isDoneType(status.type) ? new Date() : null,
        assignees: assigneeIds.length ? { create: assigneeIds.map((userId) => ({ userId })) } : undefined,
        tags: tagIds.length ? { create: [...new Set(tagIds)].map((tagId) => ({ tagId })) } : undefined,
      },
    });
    for (const [fieldId, value] of Object.entries(r.fields ?? {})) {
      if (!fields.has(fieldId) || value === null || value === undefined || value === '') continue;
      await prisma.customFieldValue.create({ data: { taskId: task.id, fieldId, value: JSON.stringify(value) } });
    }
    await addWatchers(task.id, [req.userId, ...assigneeIds]);
    await logActivity(task.id, req.userId, 'created', { csv: true });
    created++;
  }
  invalidate(ws, [['bootstrap', ws], ['tasks']], req.socketId);
  res.json({ created });
});

/* ----------------------------- Per-assignee estimates ----------------------------- */

router.put('/tasks/:id/assignees/:userId/estimate', async (req, res) => {
  const ws = await authorize(req.userId, 'task', req.params.id);
  const { minutes } = z.object({ minutes: z.number().int().min(0).max(100000).nullable() }).parse(req.body);
  const row = await prisma.taskAssignee.findUnique({ where: { taskId_userId: { taskId: req.params.id, userId: req.params.userId } } });
  if (!row) throw notFound('Assignee');
  await prisma.taskAssignee.update({ where: { taskId_userId: { taskId: req.params.id, userId: req.params.userId } }, data: { estimate: minutes } });
  // The task estimate is the sum of the per-person estimates.
  const all = await prisma.taskAssignee.findMany({ where: { taskId: req.params.id } });
  const total = all.reduce((s, a) => s + (a.estimate ?? 0), 0);
  await prisma.task.update({ where: { id: req.params.id }, data: { timeEstimate: total || null } });
  broadcastTask(ws, [req.params.id], req.socketId);
  res.json({ ok: true, total });
});

/* ----------------------------- Time in Status ----------------------------- */

router.get('/tasks/:id/time-in-status', async (req, res) => {
  await authorize(req.userId, 'task', req.params.id);
  const t = await prisma.task.findUniqueOrThrow({ where: { id: req.params.id }, select: { id: true, listId: true, createdAt: true, status: { select: { name: true, color: true, type: true } } } });
  const intervals = (await statusIntervals([t])).get(t.id) ?? [];
  res.json({ totals: totalsFor(intervals), intervals });
});

/**
 * Time-in-status and cycle/lead time data for a dashboard source (workspace, a Space or a List):
 * open tasks plus tasks closed in the last `days` days (max 365).
 */
router.get('/reports/status-time', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId);
  const days = Math.min(365, Math.max(7, Number(req.query.days) || 90));
  const since = new Date(Date.now() - days * 86400000);
  const listId = req.query.listId ? String(req.query.listId) : null;
  const spaceId = req.query.spaceId ? String(req.query.spaceId) : null;
  if (listId) await authorize(req.userId, 'list', listId);
  if (spaceId) await authorize(req.userId, 'space', spaceId);
  const tasks = await prisma.task.findMany({
    where: {
      workspaceId,
      archived: false,
      parentId: null,
      OR: [{ closedAt: null }, { closedAt: { gte: since } }],
      ...(listId ? { listId } : {}),
      list: { archived: false, ...(spaceId ? { spaceId } : {}), ...(await listScope(req.userId, workspaceId, me.role)) },
    },
    select: { id: true, name: true, seq: true, listId: true, createdAt: true, closedAt: true, status: { select: { name: true, color: true, type: true } } },
    take: 5000,
  });
  const intervals = await statusIntervals(tasks);
  const now = Date.now();
  const per = new Map<string, { name: string; color: string; type: string; seconds: number; tasks: Set<string> }>();
  for (const [taskId, list] of intervals) {
    for (const i of list) {
      // Only time spent inside the window counts.
      const from = Math.max(i.from.getTime(), since.getTime());
      const to = i.to?.getTime() ?? now;
      if (to <= from) continue;
      const k = i.name.toLowerCase();
      const e = per.get(k) ?? { name: i.name, color: i.color, type: i.type, seconds: 0, tasks: new Set<string>() };
      e.seconds += Math.round((to - from) / 1000);
      e.tasks.add(taskId);
      per.set(k, e);
    }
  }
  const completed = tasks
    .filter((t) => t.closedAt && (t.status.type === 'done' || t.status.type === 'closed'))
    .map((t) => {
      const firstActive = (intervals.get(t.id) ?? []).find((i) => i.type === 'active');
      return { id: t.id, name: t.name, seq: t.seq, createdAt: t.createdAt, startedAt: firstActive?.from ?? null, closedAt: t.closedAt! };
    });
  res.json({
    days,
    statuses: [...per.values()].map(({ tasks: ts, ...e }) => ({ ...e, tasks: ts.size, avgSeconds: Math.round(e.seconds / Math.max(1, ts.size)) })),
    completed,
  });
});

export default router;

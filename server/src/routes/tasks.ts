import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { UPLOAD_DIR } from '../lib/uploads.js';
import { trashTasks } from '../lib/trash.js';
import type { Prisma } from '@prisma/client';
import { prisma, badRequest, notFound, userSelect, toDate, forbidden } from '../lib/core.js';
import { authorize, listScope, requireMember } from '../lib/access.js';
import {
  taskInclude,
  serializeTask,
  loadTask,
  loadTaskDetail,
  effectiveStatuses,
  applyTaskPatch,
  broadcastTask,
  logActivity,
  notifyUsers,
  addWatchers,
  nextSeq,
  isDoneType,
  emitTaskEvent,
  type TaskPatch,
} from '../lib/tasks.js';

const router = Router();

export { UPLOAD_DIR };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).slice(0, 12);
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

/* ----------------------------- Read ----------------------------- */

router.get('/tasks', async (req, res) => {
  const { listId, folderId, spaceId, workspaceId, archived } = req.query as Record<string, string | undefined>;
  const where: Prisma.TaskWhereInput = { archived: archived === '1' };
  if (listId) {
    await authorize(req.userId, 'list', listId);
    where.listId = listId;
  } else if (folderId) {
    await authorize(req.userId, 'folder', folderId);
    where.list = { folderId, archived: false };
  } else if (spaceId) {
    await authorize(req.userId, 'space', spaceId);
    where.list = { spaceId, archived: false, OR: [{ folderId: null }, { folder: { archived: false } }] };
  } else if (workspaceId) {
    const me = await requireMember(req.userId, workspaceId);
    where.workspaceId = workspaceId;
    where.list = { archived: false, space: { archived: false }, ...(await listScope(req.userId, workspaceId, me.role)) };
  } else {
    throw badRequest('A location (listId, folderId, spaceId or workspaceId) is required');
  }
  const tasks = await prisma.task.findMany({
    where,
    include: taskInclude,
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  });
  res.json(tasks.map(serializeTask));
});

router.get('/tasks/:id', async (req, res) => {
  // Allow lookup by custom id, e.g. "TF-42".
  let id = req.params.id;
  const m = /^([A-Za-z]+)-(\d+)$/.exec(id);
  if (m) {
    const t = await prisma.task.findFirst({
      where: { seq: Number(m[2]), workspace: { prefix: m[1].toUpperCase(), members: { some: { userId: req.userId } } } },
      select: { id: true },
    });
    if (!t) throw notFound('Task');
    id = t.id;
  }
  await authorize(req.userId, 'task', id);
  res.json(await loadTaskDetail(id));
});

/* ----------------------------- Create ----------------------------- */

const createSchema = z.object({
  listId: z.string().optional(),
  parentId: z.string().nullable().optional(),
  name: z.string().trim().min(1, 'Task name is required'),
  description: z.string().optional(),
  statusId: z.string().optional(),
  statusName: z.string().optional(),
  priority: z.number().int().min(1).max(4).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  startDateTime: z.boolean().optional(),
  dueDateTime: z.boolean().optional(),
  timeEstimate: z.number().int().nullable().optional(),
  points: z.number().nullable().optional(),
  assigneeIds: z.array(z.string()).optional(),
  tagIds: z.array(z.string()).optional(),
  order: z.number().optional(),
  fields: z.record(z.unknown()).optional(),
});

async function createTask(body: z.infer<typeof createSchema>, userId: string) {
  let listId = body.listId;
  if (body.parentId) {
    const parent = await prisma.task.findUnique({ where: { id: body.parentId } });
    if (!parent) throw notFound('Parent task');
    listId = parent.listId;
  }
  if (!listId) throw badRequest('listId is required');
  const workspaceId = await authorize(userId, 'list', listId);
  const statuses = await effectiveStatuses(listId);
  let status = statuses.find((s) => s.id === body.statusId);
  if (!status && body.statusName) status = statuses.find((s) => s.name.toLowerCase() === body.statusName!.toLowerCase());
  status ??= statuses[0];
  const seq = await nextSeq(workspaceId);
  const task = await prisma.task.create({
    data: {
      seq,
      workspaceId,
      listId,
      parentId: body.parentId ?? null,
      name: body.name,
      description: body.description ?? '',
      statusId: status.id,
      priority: body.priority ?? null,
      startDate: toDate(body.startDate) ?? null,
      dueDate: toDate(body.dueDate) ?? null,
      startDateTime: !!body.startDate && !!body.startDateTime,
      dueDateTime: !!body.dueDate && !!body.dueDateTime,
      timeEstimate: body.timeEstimate ?? null,
      points: body.points ?? null,
      order: body.order ?? Date.now(),
      creatorId: userId,
      closedAt: isDoneType(status.type) ? new Date() : null,
      assignees: body.assigneeIds?.length ? { create: body.assigneeIds.map((id) => ({ userId: id })) } : undefined,
      tags: body.tagIds?.length ? { create: body.tagIds.map((id) => ({ tagId: id })) } : undefined,
    },
  });
  if (body.fields) {
    for (const [fieldId, value] of Object.entries(body.fields)) {
      if (value === null || value === undefined) continue;
      await prisma.customFieldValue.create({ data: { taskId: task.id, fieldId, value: JSON.stringify(value) } });
    }
  }
  await addWatchers(task.id, [userId, ...(body.assigneeIds ?? [])]);
  await logActivity(task.id, userId, 'created');
  if (body.parentId) await logActivity(body.parentId, userId, 'subtask_added', { name: task.name });
  if (body.assigneeIds?.length) {
    await notifyUsers({ workspaceId, actorId: userId, taskId: task.id, type: 'assigned', text: 'assigned this task to you', userIds: body.assigneeIds });
  }
  await emitTaskEvent({ type: 'task_created', taskId: task.id, workspaceId, actorId: userId });
  return { task, workspaceId };
}

router.post('/tasks', async (req, res) => {
  const body = createSchema.parse(req.body);
  const { task, workspaceId } = await createTask(body, req.userId);
  broadcastTask(workspaceId, [task.id, ...(body.parentId ? [body.parentId] : [])], req.socketId, true);
  res.json(await loadTask(task.id));
});

/* ----------------------------- Update ----------------------------- */

const patchSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  statusId: z.string().optional(),
  statusName: z.string().optional(),
  priority: z.number().int().min(1).max(4).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  startDateTime: z.boolean().optional(),
  dueDateTime: z.boolean().optional(),
  timeEstimate: z.number().int().nullable().optional(),
  points: z.number().nullable().optional(),
  order: z.number().optional(),
  listId: z.string().optional(),
  parentId: z.string().nullable().optional(),
  archived: z.boolean().optional(),
  typeId: z.string().nullable().optional(),
  recurrence: z
    .object({
      freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
      interval: z.number().int().min(1).max(365),
      weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      on: z.enum(['done', 'schedule']),
      createNew: z.boolean().optional(),
      until: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

router.patch('/tasks/:id', async (req, res) => {
  await authorize(req.userId, 'task', req.params.id);
  const patch = patchSchema.parse(req.body) as TaskPatch;
  const before = await prisma.task.findUnique({ where: { id: req.params.id }, select: { parentId: true } });
  const { workspaceId, changed, recurredTo } = await applyTaskPatch(req.params.id, patch, req.userId);
  const affectsCounts = !!recurredTo || changed.some((k) => ['statusId', 'listId', 'archived', 'parentId'].includes(k));
  const ids = [req.params.id];
  if (recurredTo && recurredTo !== req.params.id) ids.push(recurredTo);
  if (before?.parentId) ids.push(before.parentId);
  if (patch.parentId) ids.push(patch.parentId);
  broadcastTask(workspaceId, ids, req.socketId, affectsCounts);
  res.json(await loadTask(req.params.id));
});

router.post('/tasks/bulk', async (req, res) => {
  const body = z
    .object({
      ids: z.array(z.string()).min(1),
      action: z.enum(['update', 'delete', 'duplicate']).default('update'),
      data: patchSchema
        .extend({
          addAssigneeIds: z.array(z.string()).optional(),
          removeAssigneeIds: z.array(z.string()).optional(),
          addTagIds: z.array(z.string()).optional(),
          removeTagIds: z.array(z.string()).optional(),
        })
        .default({}),
    })
    .parse(req.body);
  let workspaceId = '';
  for (const id of body.ids) workspaceId = await authorize(req.userId, 'task', id);

  if (body.action === 'delete') {
    await trashTasks(body.ids, req.userId, workspaceId);
  } else if (body.action === 'duplicate') {
    for (const id of body.ids) await duplicateTask(id, req.userId);
  } else {
    const { addAssigneeIds, removeAssigneeIds, addTagIds, removeTagIds, ...patch } = body.data;
    for (const id of body.ids) {
      await applyTaskPatch(id, patch as TaskPatch, req.userId);
      if (addAssigneeIds?.length || removeAssigneeIds?.length) {
        const current = (await prisma.taskAssignee.findMany({ where: { taskId: id } })).map((a) => a.userId);
        const next = new Set(current);
        addAssigneeIds?.forEach((u) => next.add(u));
        removeAssigneeIds?.forEach((u) => next.delete(u));
        await setAssignees(id, [...next], req.userId, workspaceId);
      }
      if (addTagIds?.length || removeTagIds?.length) {
        const current = (await prisma.taskTag.findMany({ where: { taskId: id } })).map((a) => a.tagId);
        const next = new Set(current);
        addTagIds?.forEach((t) => next.add(t));
        removeTagIds?.forEach((t) => next.delete(t));
        await setTags(id, [...next], req.userId);
      }
    }
  }
  broadcastTask(workspaceId, body.ids, req.socketId, true);
  res.json({ ok: true });
});

router.delete('/tasks/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const t = await prisma.task.findUnique({ where: { id: req.params.id }, select: { parentId: true } });
  await emitTaskEvent({ type: 'task_deleted', taskId: req.params.id, workspaceId, actorId: req.userId });
  await trashTasks([req.params.id], req.userId, workspaceId);
  broadcastTask(workspaceId, [req.params.id, ...(t?.parentId ? [t.parentId] : [])], req.socketId, true);
  res.json({ ok: true });
});

async function duplicateTask(id: string, userId: string, parentId?: string) {
  const src = await prisma.task.findUniqueOrThrow({
    where: { id },
    include: {
      assignees: true,
      tags: true,
      fieldValues: true,
      checklists: { include: { items: true } },
      subtasks: { where: { archived: false } },
    },
  });
  const seq = await nextSeq(src.workspaceId);
  const copy = await prisma.task.create({
    data: {
      seq,
      workspaceId: src.workspaceId,
      listId: src.listId,
      parentId: parentId ?? src.parentId,
      name: parentId ? src.name : `${src.name} (copy)`,
      description: src.description,
      statusId: src.statusId,
      priority: src.priority,
      startDate: src.startDate,
      dueDate: src.dueDate,
      startDateTime: src.startDateTime,
      dueDateTime: src.dueDateTime,
      timeEstimate: src.timeEstimate,
      points: src.points,
      order: src.order + 0.5,
      creatorId: userId,
      assignees: { create: src.assignees.map((a) => ({ userId: a.userId })) },
      tags: { create: src.tags.map((t) => ({ tagId: t.tagId })) },
      fieldValues: { create: src.fieldValues.map((v) => ({ fieldId: v.fieldId, value: v.value })) },
      watchers: { create: [{ userId }] },
    },
  });
  for (const c of src.checklists) {
    await prisma.checklist.create({
      data: {
        taskId: copy.id,
        name: c.name,
        order: c.order,
        items: { create: c.items.map((i) => ({ name: i.name, resolved: false, order: i.order, assigneeId: i.assigneeId })) },
      },
    });
  }
  for (const s of src.subtasks) await duplicateTask(s.id, userId, copy.id);
  await logActivity(copy.id, userId, 'created', { duplicatedFrom: src.name });
  return copy;
}

router.post('/tasks/:id/duplicate', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const copy = await duplicateTask(req.params.id, req.userId);
  broadcastTask(workspaceId, [copy.id], req.socketId, true);
  res.json(await loadTask(copy.id));
});

/* --------------------- Assignees / tags / watchers --------------------- */

async function setAssignees(taskId: string, userIds: string[], actorId: string, workspaceId: string) {
  const current = (await prisma.taskAssignee.findMany({ where: { taskId } })).map((a) => a.userId);
  const added = userIds.filter((u) => !current.includes(u));
  const removed = current.filter((u) => !userIds.includes(u));
  if (!added.length && !removed.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: [...added, ...removed] } }, select: userSelect });
  const name = (id: string) => users.find((u) => u.id === id)?.name ?? 'someone';
  await prisma.taskAssignee.deleteMany({ where: { taskId, userId: { in: removed } } });
  for (const u of added) await prisma.taskAssignee.create({ data: { taskId, userId: u } });
  await addWatchers(taskId, added);
  for (const u of added) await logActivity(taskId, actorId, 'assignee_add', { userId: u, name: name(u) });
  for (const u of removed) await logActivity(taskId, actorId, 'assignee_remove', { userId: u, name: name(u) });
  await notifyUsers({ workspaceId, actorId, taskId, type: 'assigned', text: 'assigned this task to you', userIds: added });
  for (const u of added) await emitTaskEvent({ type: 'assignee_added', taskId, workspaceId, actorId, data: { userId: u } });
}

async function setTags(taskId: string, tagIds: string[], actorId: string) {
  const current = (await prisma.taskTag.findMany({ where: { taskId } })).map((a) => a.tagId);
  const added = tagIds.filter((u) => !current.includes(u));
  const removed = current.filter((u) => !tagIds.includes(u));
  const tags = await prisma.tag.findMany({ where: { id: { in: [...added, ...removed] } } });
  await prisma.taskTag.deleteMany({ where: { taskId, tagId: { in: removed } } });
  for (const t of added) await prisma.taskTag.create({ data: { taskId, tagId: t } });
  for (const t of added) await logActivity(taskId, actorId, 'tag_add', { name: tags.find((x) => x.id === t)?.name });
  for (const t of removed) await logActivity(taskId, actorId, 'tag_remove', { name: tags.find((x) => x.id === t)?.name });
  const ws = tags[0]?.workspaceId;
  if (ws) for (const t of added) await emitTaskEvent({ type: 'tag_added', taskId, workspaceId: ws, actorId, data: { tagId: t } });
}

router.put('/tasks/:id/assignees', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { userIds } = z.object({ userIds: z.array(z.string()) }).parse(req.body);
  await setAssignees(req.params.id, userIds, req.userId, workspaceId);
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json(await loadTask(req.params.id));
});

router.put('/tasks/:id/tags', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { tagIds } = z.object({ tagIds: z.array(z.string()) }).parse(req.body);
  await setTags(req.params.id, tagIds, req.userId);
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json(await loadTask(req.params.id));
});

router.put('/tasks/:id/watchers', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { userIds } = z.object({ userIds: z.array(z.string()) }).parse(req.body);
  await prisma.taskWatcher.deleteMany({ where: { taskId: req.params.id } });
  await addWatchers(req.params.id, userIds);
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Custom field values ----------------------------- */

router.put('/tasks/:id/fields/:fieldId', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const field = await prisma.customField.findUnique({ where: { id: req.params.fieldId } });
  if (!field || field.workspaceId !== workspaceId) throw notFound('Custom field');
  const { value } = z.object({ value: z.unknown() }).parse(req.body);
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
  if (empty) {
    await prisma.customFieldValue.deleteMany({ where: { taskId: req.params.id, fieldId: field.id } });
  } else {
    await prisma.customFieldValue.upsert({
      where: { taskId_fieldId: { taskId: req.params.id, fieldId: field.id } },
      create: { taskId: req.params.id, fieldId: field.id, value: JSON.stringify(value) },
      update: { value: JSON.stringify(value) },
    });
  }
  await logActivity(req.params.id, req.userId, 'field', { name: field.name, cleared: empty });
  await emitTaskEvent({ type: 'field_changed', taskId: req.params.id, workspaceId, actorId: req.userId, data: { fieldId: field.id, value: empty ? null : value } });
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json(await loadTask(req.params.id));
});

/* ----------------------------- Relationships ----------------------------- */

router.post('/tasks/:id/relations', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { otherId, kind } = z
    .object({ otherId: z.string(), kind: z.enum(['waiting_on', 'blocking', 'linked']) })
    .parse(req.body);
  if (otherId === req.params.id) throw badRequest('A task cannot depend on itself');
  const otherWs = await authorize(req.userId, 'task', otherId);
  if (otherWs !== workspaceId) throw badRequest('Tasks must be in the same workspace');
  const [taskId, dependsOnId] = kind === 'blocking' ? [otherId, req.params.id] : [req.params.id, otherId];
  await prisma.taskDependency.deleteMany({
    where: { OR: [{ taskId, dependsOnId }, { taskId: dependsOnId, dependsOnId: taskId }] },
  });
  await prisma.taskDependency.create({ data: { taskId, dependsOnId, type: kind === 'linked' ? 'linked' : 'waiting_on' } });
  const other = await prisma.task.findUnique({ where: { id: otherId }, select: { name: true } });
  await logActivity(req.params.id, req.userId, 'relation_add', { kind, name: other?.name });
  broadcastTask(workspaceId, [req.params.id, otherId], req.socketId);
  res.json({ ok: true });
});

router.delete('/relations/:id', async (req, res) => {
  const dep = await prisma.taskDependency.findUnique({ where: { id: req.params.id } });
  if (!dep) throw notFound('Relationship');
  const workspaceId = await authorize(req.userId, 'task', dep.taskId);
  await prisma.taskDependency.delete({ where: { id: dep.id } });
  broadcastTask(workspaceId, [dep.taskId, dep.dependsOnId], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Checklists ----------------------------- */

router.post('/tasks/:id/checklists', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { name, items } = z
    .object({ name: z.string().trim().min(1).default('Checklist'), items: z.array(z.string()).optional() })
    .parse(req.body);
  const last = await prisma.checklist.findFirst({ where: { taskId: req.params.id }, orderBy: { order: 'desc' } });
  const checklist = await prisma.checklist.create({
    data: {
      taskId: req.params.id,
      name,
      order: (last?.order ?? 0) + 1000,
      items: items?.length ? { create: items.map((n, i) => ({ name: n, order: i * 1000 })) } : undefined,
    },
  });
  await logActivity(req.params.id, req.userId, 'checklist_add', { name });
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json(checklist);
});

router.patch('/checklists/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'checklist', req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), order: z.number().optional() }).parse(req.body);
  const c = await prisma.checklist.update({ where: { id: req.params.id }, data: body });
  broadcastTask(workspaceId, [c.taskId], req.socketId);
  res.json(c);
});

router.delete('/checklists/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'checklist', req.params.id);
  const c = await prisma.checklist.delete({ where: { id: req.params.id } });
  broadcastTask(workspaceId, [c.taskId], req.socketId);
  res.json({ ok: true });
});

router.post('/checklists/:id/items', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'checklist', req.params.id);
  const { name } = z.object({ name: z.string().trim().min(1) }).parse(req.body);
  const last = await prisma.checklistItem.findFirst({ where: { checklistId: req.params.id }, orderBy: { order: 'desc' } });
  const item = await prisma.checklistItem.create({
    data: { checklistId: req.params.id, name, order: (last?.order ?? 0) + 1000 },
    include: { checklist: { select: { taskId: true } } },
  });
  broadcastTask(workspaceId, [item.checklist.taskId], req.socketId);
  res.json(item);
});

router.patch('/checklist-items/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'checklistItem', req.params.id);
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      resolved: z.boolean().optional(),
      assigneeId: z.string().nullable().optional(),
      order: z.number().optional(),
    })
    .parse(req.body);
  const item = await prisma.checklistItem.update({
    where: { id: req.params.id },
    data: body,
    include: { checklist: { select: { taskId: true } } },
  });
  if (body.resolved !== undefined) {
    await logActivity(item.checklist.taskId, req.userId, body.resolved ? 'checklist_resolved' : 'checklist_unresolved', {
      name: item.name,
    });
  }
  broadcastTask(workspaceId, [item.checklist.taskId], req.socketId);
  res.json(item);
});

router.delete('/checklist-items/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'checklistItem', req.params.id);
  const item = await prisma.checklistItem.delete({
    where: { id: req.params.id },
    include: { checklist: { select: { taskId: true } } },
  });
  broadcastTask(workspaceId, [item.checklist.taskId], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Attachments ----------------------------- */

router.post('/tasks/:id/attachments', upload.single('file'), async (req, res) => {
  const taskId = String(req.params.id);
  const workspaceId = await authorize(req.userId, 'task', taskId);
  if (!req.file) throw badRequest('No file uploaded');
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const a = await prisma.attachment.create({
    data: {
      taskId,
      userId: req.userId,
      name,
      url: `/uploads/${req.file.filename}`,
      size: req.file.size,
      mimeType: req.file.mimetype,
    },
    include: { user: { select: userSelect } },
  });
  await logActivity(taskId, req.userId, 'attachment', { name });
  broadcastTask(workspaceId, [taskId], req.socketId);
  res.json(a);
});

router.delete('/attachments/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'attachment', req.params.id);
  const a = await prisma.attachment.delete({ where: { id: req.params.id } });
  const file = path.join(UPLOAD_DIR, path.basename(a.url));
  fs.promises.unlink(file).catch(() => undefined);
  broadcastTask(workspaceId, [a.taskId], req.socketId);
  res.json({ ok: true });
});

/* ----------------------------- Time tracking ----------------------------- */

const timeInclude = {
  user: { select: userSelect },
  task: { select: { id: true, name: true, seq: true, listId: true, status: true } },
} as const;

async function stopRunning(userId: string) {
  const running = await prisma.timeEntry.findMany({ where: { userId, endedAt: null } });
  for (const e of running) {
    const endedAt = new Date();
    await prisma.timeEntry.update({
      where: { id: e.id },
      data: { endedAt, duration: Math.max(1, Math.round((endedAt.getTime() - e.startedAt.getTime()) / 1000)) },
    });
  }
  return running;
}

router.get('/time/running', async (req, res) => {
  const entry = await prisma.timeEntry.findFirst({ where: { userId: req.userId, endedAt: null }, include: timeInclude });
  res.json(entry);
});

router.post('/tasks/:id/time/start', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const stopped = await stopRunning(req.userId);
  const entry = await prisma.timeEntry.create({
    data: { taskId: req.params.id, userId: req.userId, startedAt: new Date() },
    include: timeInclude,
  });
  broadcastTask(workspaceId, [req.params.id, ...stopped.map((s) => s.taskId)], req.socketId);
  res.json(entry);
});

router.post('/time/stop', async (req, res) => {
  const stopped = await stopRunning(req.userId);
  for (const s of stopped) {
    const ws = await authorize(req.userId, 'task', s.taskId);
    await logActivity(s.taskId, req.userId, 'time_tracked', {});
    broadcastTask(ws, [s.taskId], req.socketId);
  }
  res.json({ ok: true });
});

router.post('/tasks/:id/time', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const body = z
    .object({
      duration: z.number().int().min(1),
      startedAt: z.string().optional(),
      description: z.string().default(''),
      billable: z.boolean().default(false),
      tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
    })
    .parse(req.body);
  const startedAt = body.startedAt ? new Date(body.startedAt) : new Date(Date.now() - body.duration * 1000);
  const entry = await prisma.timeEntry.create({
    data: {
      taskId: req.params.id,
      userId: req.userId,
      startedAt,
      endedAt: new Date(startedAt.getTime() + body.duration * 1000),
      duration: body.duration,
      description: body.description,
      billable: body.billable,
      tags: JSON.stringify([...new Set(body.tags.map((t) => t.toLowerCase()))]),
    },
    include: timeInclude,
  });
  await logActivity(req.params.id, req.userId, 'time_tracked', { duration: body.duration });
  broadcastTask(workspaceId, [req.params.id], req.socketId);
  res.json(entry);
});

router.patch('/time/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'timeEntry', req.params.id);
  const body = z
    .object({ duration: z.number().int().min(1).optional(), description: z.string().optional(), billable: z.boolean().optional(), tags: z.array(z.string().trim().min(1).max(40)).max(10).optional() })
    .parse(req.body);
  const e = await prisma.timeEntry.findUniqueOrThrow({ where: { id: req.params.id } });
  if (e.userId !== req.userId) throw forbidden('You can only edit your own time entries');
  const { tags, ...rest } = body;
  const data: Prisma.TimeEntryUpdateInput = { ...rest, ...(tags ? { tags: JSON.stringify([...new Set(tags.map((t) => t.toLowerCase()))]) } : {}) };
  if (body.duration) data.endedAt = new Date(e.startedAt.getTime() + body.duration * 1000);
  const updated = await prisma.timeEntry.update({ where: { id: e.id }, data, include: timeInclude });
  broadcastTask(workspaceId, [e.taskId], req.socketId);
  res.json(updated);
});

router.delete('/time/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'timeEntry', req.params.id);
  const e = await prisma.timeEntry.delete({ where: { id: req.params.id } });
  broadcastTask(workspaceId, [e.taskId], req.socketId);
  res.json({ ok: true });
});

/** Timesheet: entries in a date range for a workspace (optionally one user). */
router.get('/time', async (req, res) => {
  const { workspaceId, from, to, userId } = req.query as Record<string, string | undefined>;
  if (!workspaceId) throw badRequest('workspaceId is required');
  const me = await requireMember(req.userId, workspaceId);
  const entries = await prisma.timeEntry.findMany({
    where: {
      task: { workspaceId, list: await listScope(req.userId, workspaceId, me.role) },
      ...(userId ? { userId } : {}),
      startedAt: { gte: from ? new Date(from) : undefined, lt: to ? new Date(to) : undefined },
    },
    include: timeInclude,
    orderBy: { startedAt: 'asc' },
  });
  res.json(entries);
});

export default router;

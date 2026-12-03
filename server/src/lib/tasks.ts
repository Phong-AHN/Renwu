import type { Prisma, Status } from '@prisma/client';
import { prisma, userSelect, parseJSON, toDate, badRequest, notFound, htmlToText, appUrl } from './core.js';
import { emitToUser, invalidate } from './realtime.js';
import { enqueue } from './queue.js';

export const taskInclude = {
  status: true,
  assignees: { include: { user: { select: userSelect } } },
  tags: { include: { tag: true } },
  fieldValues: true,
  list: { select: { id: true, name: true, spaceId: true, folderId: true, color: true } },
  subtasks: { where: { archived: false }, select: { id: true, status: { select: { type: true } } } },
  checklists: { select: { items: { select: { resolved: true } } } },
  timeEntries: { select: { duration: true, endedAt: true, startedAt: true } },
  watchers: { select: { userId: true } },
  dependencies: { select: { dependsOnId: true, type: true } },
  dependents: { select: { taskId: true, type: true } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.TaskInclude;

export type TaskWithInclude = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

export const isDoneType = (type: string) => type === 'done' || type === 'closed';

export function serializeTask(t: TaskWithInclude) {
  const now = Date.now();
  const timeSpent = t.timeEntries.reduce(
    (sum, e) => sum + (e.endedAt ? e.duration : Math.max(0, Math.floor((now - e.startedAt.getTime()) / 1000))),
    0,
  );
  const items = t.checklists.flatMap((c) => c.items);
  return {
    id: t.id,
    seq: t.seq,
    workspaceId: t.workspaceId,
    listId: t.listId,
    parentId: t.parentId,
    name: t.name,
    description: t.description,
    statusId: t.statusId,
    status: { id: t.status.id, name: t.status.name, color: t.status.color, type: t.status.type, order: t.status.order },
    priority: t.priority,
    startDate: t.startDate,
    dueDate: t.dueDate,
    startDateTime: t.startDateTime,
    dueDateTime: t.dueDateTime,
    recurrence: parseJSON<Recurrence | null>(t.recurrence ?? 'null', null),
    typeId: t.typeId,
    timeEstimate: t.timeEstimate,
    points: t.points,
    order: t.order,
    archived: t.archived,
    creatorId: t.creatorId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    closedAt: t.closedAt,
    list: t.list,
    assignees: t.assignees.map((a) => a.user),
    assigneeEstimates: Object.fromEntries(t.assignees.filter((a) => a.estimate !== null).map((a) => [a.userId, a.estimate])),
    tags: t.tags.map((x) => x.tag),
    fields: Object.fromEntries(t.fieldValues.map((v) => [v.fieldId, parseJSON(v.value, null)])),
    subtaskCount: t.subtasks.length,
    subtaskDone: t.subtasks.filter((s) => isDoneType(s.status.type)).length,
    checklistTotal: items.length,
    checklistDone: items.filter((i) => i.resolved).length,
    commentCount: t._count.comments,
    attachmentCount: t._count.attachments,
    timeSpent,
    watcherIds: t.watchers.map((w) => w.userId),
    waitingOn: t.dependencies.filter((d) => d.type === 'waiting_on').map((d) => d.dependsOnId),
    blocking: t.dependents.filter((d) => d.type === 'waiting_on').map((d) => d.taskId),
    linked: [
      ...t.dependencies.filter((d) => d.type === 'linked').map((d) => d.dependsOnId),
      ...t.dependents.filter((d) => d.type === 'linked').map((d) => d.taskId),
    ],
  };
}

export async function loadTask(id: string) {
  const t = await prisma.task.findUnique({ where: { id }, include: taskInclude });
  if (!t) throw notFound('Task');
  return serializeTask(t);
}

/** Full payload for the task detail modal. */
export async function loadTaskDetail(id: string) {
  const base = await prisma.task.findUnique({ where: { id }, include: taskInclude });
  if (!base) throw notFound('Task');
  const [subtasks, checklists, attachments, comments, activities, timeEntries, deps, watchers, creator, list, parent] =
    await Promise.all([
      prisma.task.findMany({
        where: { parentId: id, archived: false },
        include: taskInclude,
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.checklist.findMany({
        where: { taskId: id },
        include: { items: { orderBy: { order: 'asc' }, include: { assignee: { select: userSelect } } } },
        orderBy: { order: 'asc' },
      }),
      prisma.attachment.findMany({
        where: { taskId: id },
        include: { user: { select: userSelect } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.comment.findMany({
        where: { taskId: id },
        include: { user: { select: userSelect }, assignee: { select: userSelect } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.activity.findMany({
        where: { taskId: id },
        include: { user: { select: userSelect } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.timeEntry.findMany({
        where: { taskId: id },
        include: { user: { select: userSelect } },
        orderBy: { startedAt: 'desc' },
      }),
      prisma.taskDependency.findMany({
        where: { OR: [{ taskId: id }, { dependsOnId: id }] },
        include: {
          task: { select: { id: true, name: true, seq: true, status: true, listId: true } },
          dependsOn: { select: { id: true, name: true, seq: true, status: true, listId: true } },
        },
      }),
      prisma.taskWatcher.findMany({ where: { taskId: id }, include: { user: { select: userSelect } } }),
      prisma.user.findUnique({ where: { id: base.creatorId }, select: userSelect }),
      prisma.list.findUnique({
        where: { id: base.listId },
        include: { space: { select: { id: true, name: true, color: true } }, folder: { select: { id: true, name: true } } },
      }),
      base.parentId
        ? prisma.task.findUnique({ where: { id: base.parentId }, select: { id: true, name: true, seq: true } })
        : null,
    ]);

  const relations = deps.map((d) => {
    const outgoing = d.taskId === id;
    const other = outgoing ? d.dependsOn : d.task;
    let kind: 'waiting_on' | 'blocking' | 'linked' = 'linked';
    if (d.type === 'waiting_on') kind = outgoing ? 'waiting_on' : 'blocking';
    return { id: d.id, kind, task: other };
  });

  return {
    ...serializeTask(base),
    publicToken: base.publicToken,
    subtasks: subtasks.map(serializeTask),
    checklists,
    attachments,
    comments: comments.map((c) => ({ ...c, reactions: parseJSON<Record<string, string[]>>(c.reactions, {}) })),
    activities: activities.map((a) => ({ ...a, data: parseJSON<Record<string, unknown>>(a.data, {}) })),
    timeEntries,
    relations,
    watchers: watchers.map((w) => w.user),
    creator,
    location: list
      ? { space: list.space, folder: list.folder, list: { id: list.id, name: list.name, color: list.color } }
      : null,
    parent,
  };
}

export async function effectiveStatuses(listId: string): Promise<Status[]> {
  const own = await prisma.status.findMany({ where: { listId }, orderBy: { order: 'asc' } });
  if (own.length) return own;
  const list = await prisma.list.findUnique({ where: { id: listId }, select: { spaceId: true } });
  if (!list) throw notFound('List');
  return prisma.status.findMany({ where: { spaceId: list.spaceId }, orderBy: { order: 'asc' } });
}

/** Pick the best matching status in a target set (same id → same name → same type → first). */
export function remapStatus(current: { id: string; name: string; type: string }, target: Status[]): Status {
  return (
    target.find((s) => s.id === current.id) ||
    target.find((s) => s.name.toLowerCase() === current.name.toLowerCase()) ||
    target.find((s) => s.type === current.type) ||
    target[0]
  );
}

export async function logActivity(taskId: string, userId: string, type: string, data: Record<string, unknown> = {}) {
  // Collapse rapid-fire description edits into one entry.
  if (type === 'description') {
    const recent = await prisma.activity.findFirst({
      where: { taskId, userId, type, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (recent) {
      await prisma.activity.update({ where: { id: recent.id }, data: { createdAt: new Date() } });
      return;
    }
  }
  await prisma.activity.create({ data: { taskId, userId, type, data: JSON.stringify(data) } });
}

export async function notifyUsers(opts: {
  workspaceId: string;
  /** null for system notifications (e.g. reminders sent by the worker). */
  actorId: string | null;
  taskId?: string | null;
  type: string;
  text: string;
  userIds: string[];
}) {
  let recipients = [...new Set(opts.userIds)].filter((u) => u && u !== opts.actorId);
  if (!recipients.length) return;
  // Respect each person's notification settings.
  const prefs = await prisma.user.findMany({ where: { id: { in: recipients } }, select: { id: true, email: true, notifyPrefs: true } });
  const prefOf = (id: string) => parseJSON<{ muted?: string[]; email?: boolean; push?: boolean }>(prefs.find((p) => p.id === id)?.notifyPrefs ?? '{}', {});
  const typeKey = opts.type === 'comment_mention' ? 'mention' : opts.type;
  recipients = recipients.filter((u) => !(prefOf(u).muted ?? []).includes(typeKey));
  if (!recipients.length) return;
  const actor = opts.actorId ? await prisma.user.findUnique({ where: { id: opts.actorId }, select: userSelect }) : null;
  for (const userId of recipients) {
    const n = await prisma.notification.create({
      data: {
        userId,
        workspaceId: opts.workspaceId,
        actorId: opts.actorId,
        taskId: opts.taskId ?? null,
        type: opts.type,
        text: opts.text,
      },
      include: { task: { select: { id: true, name: true, seq: true } } },
    });
    emitToUser(userId, 'notification:new', { ...n, actor });
    const p = prefOf(userId);
    const email = prefs.find((x) => x.id === userId)?.email;
    if (mailer && p.email && email && !email.endsWith('.renwu.local')) {
      const subject = `${actor?.name ?? 'Renwu'} ${opts.text.slice(0, 80)}${n.task ? ` — ${n.task.name}` : ''}`;
      void mailer(email, subject, `${actor?.name ?? 'Renwu'} ${opts.text}${n.task ? `\n\nTask: ${n.task.name}` : ''}\n\n${appUrl()}${n.task ? `/t/${n.task.id}` : '/inbox'}`);
    }
    // Browser push to the devices this person turned on (Settings → Notifications).
    if (pusher && p.push !== false) {
      pusher(userId, {
        title: n.task ? n.task.name : (actor?.name ?? 'Renwu'),
        body: `${actor?.name ?? 'Renwu'} ${opts.text}`.slice(0, 240),
        url: n.task ? `/t/${n.task.id}` : '/inbox',
        tag: n.id,
      });
    }
  }
}

/** Assignees + watchers of a task. */
export async function taskAudience(taskId: string) {
  const [a, w] = await Promise.all([
    prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } }),
    prisma.taskWatcher.findMany({ where: { taskId }, select: { userId: true } }),
  ]);
  return [...new Set([...a.map((x) => x.userId), ...w.map((x) => x.userId)])];
}

export async function addWatchers(taskId: string, userIds: string[]) {
  for (const userId of new Set(userIds)) {
    await prisma.taskWatcher.upsert({
      where: { taskId_userId: { taskId, userId } },
      create: { taskId, userId },
      update: {},
    });
  }
}

/* ----------------------------- Task events (automations) ----------------------------- */

export interface TaskEvent {
  type: string;
  taskId: string;
  workspaceId: string;
  actorId: string;
  data?: Record<string, unknown>;
  /** How many automation hops led here (chains are capped). */
  depth?: number;
}
const eventHandlers: ((e: TaskEvent) => Promise<void>)[] = [];
export const onTaskEvent = (h: (e: TaskEvent) => Promise<void>) => {
  if (!eventHandlers.includes(h)) eventHandlers.push(h);
};
export async function emitTaskEvent(e: TaskEvent) {
  if ((e.depth ?? 0) >= 3) return;
  for (const h of eventHandlers) await h(e).catch((err) => console.error('[task-event]', err));
}

/** Optional hook to e-mail notifications (registered by lib/outbound when SMTP is configured). */
let mailer: ((to: string, subject: string, text: string) => Promise<unknown>) | null = null;
let pusher: ((userId: string, payload: { title: string; body: string; url: string; tag?: string }) => void) | null = null;
export const setNotificationPusher = (fn: typeof pusher) => {
  pusher = fn;
};

export const setNotificationMailer = (fn: typeof mailer) => {
  mailer = fn;
};

const PRIORITY_NAMES: Record<number, string> = { 1: 'Urgent', 2: 'High', 3: 'Normal', 4: 'Low' };
export const priorityName = (p: number | null | undefined) => (p ? PRIORITY_NAMES[p] : 'None');

export interface TaskPatch {
  name?: string;
  description?: string;
  statusId?: string;
  statusName?: string;
  priority?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  startDateTime?: boolean;
  dueDateTime?: boolean;
  recurrence?: Recurrence | null;
  typeId?: string | null;
  timeEstimate?: number | null;
  points?: number | null;
  order?: number;
  listId?: string;
  parentId?: string | null;
  archived?: boolean;
}

/**
 * Apply a patch to a task: validates, writes, logs activity and notifies.
 * Does NOT broadcast — callers batch the invalidation.
 */
export async function applyTaskPatch(taskId: string, patch: TaskPatch, userId: string, ctx: { depth?: number } = {}) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { status: true, list: { select: { id: true, name: true } } },
  });
  if (!task) throw notFound('Task');
  const data: Prisma.TaskUncheckedUpdateInput = {};
  const activities: [string, Record<string, unknown>][] = [];
  let becameDone = false;
  const notes: { type: string; text: string }[] = [];

  if (patch.name !== undefined && patch.name.trim() && patch.name.trim() !== task.name) {
    data.name = patch.name.trim();
    activities.push(['name', { from: task.name, to: data.name }]);
  }
  if (patch.description !== undefined && patch.description !== task.description) {
    data.description = patch.description;
    activities.push(['description', {}]);
  }

  let targetListId = task.listId;
  if (patch.listId && patch.listId !== task.listId) {
    const target = await prisma.list.findUnique({
      where: { id: patch.listId },
      include: { space: { select: { workspaceId: true } } },
    });
    if (!target || target.space.workspaceId !== task.workspaceId) throw badRequest('Invalid target list');
    targetListId = target.id;
    data.listId = target.id;
    if (!patch.statusId) {
      const statuses = await effectiveStatuses(target.id);
      data.statusId = remapStatus(task.status, statuses).id;
    }
    activities.push(['moved', { from: task.list.name, to: target.name }]);
  }

  if (patch.statusName && !patch.statusId) {
    const statuses = await effectiveStatuses(targetListId);
    const match = statuses.find((s) => s.name.toLowerCase() === patch.statusName!.toLowerCase());
    if (match) patch.statusId = match.id;
  }

  const newStatusId = patch.statusId ?? (data.statusId as string | undefined);
  if (newStatusId && newStatusId !== task.statusId) {
    const statuses = await effectiveStatuses(targetListId);
    const s = statuses.find((x) => x.id === newStatusId);
    if (!s) throw badRequest('Status does not belong to this list');
    data.statusId = s.id;
    const wasDone = isDoneType(task.status.type);
    const nowDone = isDoneType(s.type);
    becameDone = !wasDone && nowDone;
    if (!wasDone && nowDone) data.closedAt = new Date();
    if (wasDone && !nowDone) data.closedAt = null;
    activities.push([
      'status',
      { from: { name: task.status.name, color: task.status.color }, to: { name: s.name, color: s.color } },
    ]);
    notes.push({ type: 'status', text: `changed status from ${task.status.name} to ${s.name}` });
  }

  if (patch.priority !== undefined && patch.priority !== task.priority) {
    data.priority = patch.priority;
    activities.push(['priority', { from: task.priority, to: patch.priority }]);
    notes.push({ type: 'priority', text: `set priority to ${priorityName(patch.priority)}` });
  }
  for (const key of ['startDate', 'dueDate'] as const) {
    if (patch[key] !== undefined) {
      const d = toDate(patch[key]);
      const prev = task[key];
      if ((d?.getTime() ?? null) !== (prev?.getTime() ?? null)) {
        data[key] = d;
        activities.push([key === 'dueDate' ? 'due_date' : 'start_date', { from: prev, to: d }]);
        if (key === 'dueDate')
          notes.push({ type: 'due_date', text: d ? `changed due date to ${d.toDateString()}` : 'removed due date' });
      }
    }
  }
  for (const key of ['startDateTime', 'dueDateTime'] as const) {
    if (patch[key] !== undefined && patch[key] !== task[key]) data[key] = patch[key];
  }
  if (patch.recurrence !== undefined) {
    const next = patch.recurrence ? JSON.stringify(patch.recurrence) : null;
    if (next !== task.recurrence) {
      data.recurrence = next;
      activities.push(['recurrence', { rule: patch.recurrence ? describeRecurrence(patch.recurrence) : null }]);
    }
  }
  if (patch.typeId !== undefined && patch.typeId !== task.typeId) {
    if (patch.typeId) {
      const type = await prisma.taskType.findUnique({ where: { id: patch.typeId } });
      if (!type || type.workspaceId !== task.workspaceId) throw badRequest('Unknown task type');
    }
    data.typeId = patch.typeId;
  }
  if (patch.timeEstimate !== undefined && patch.timeEstimate !== task.timeEstimate) {
    data.timeEstimate = patch.timeEstimate;
    activities.push(['time_estimate', { from: task.timeEstimate, to: patch.timeEstimate }]);
  }
  if (patch.points !== undefined && patch.points !== task.points) {
    data.points = patch.points;
    activities.push(['points', { from: task.points, to: patch.points }]);
  }
  if (patch.order !== undefined) data.order = patch.order;
  if (patch.parentId !== undefined && patch.parentId !== task.parentId) {
    if (patch.parentId) {
      if (patch.parentId === task.id) throw badRequest('A task cannot be its own parent');
      const parent = await prisma.task.findUnique({ where: { id: patch.parentId } });
      if (!parent || parent.workspaceId !== task.workspaceId) throw badRequest('Invalid parent');
      data.parentId = parent.id;
      // Refuse cycles: the new parent can't be this task's own descendant.
      for (let p: string | null = parent.parentId, hops = 0; p && hops < 50; hops++) {
        if (p === task.id) throw badRequest('A task cannot become a subtask of its own subtask');
        p = (await prisma.task.findUnique({ where: { id: p }, select: { parentId: true } }))?.parentId ?? null;
      }
      if (parent.listId !== targetListId) {
        data.listId = parent.listId;
        const statuses = await effectiveStatuses(parent.listId);
        data.statusId = remapStatus(task.status, statuses).id;
      }
      activities.push(['parent', { to: parent.name }]);
    } else {
      data.parentId = null;
      activities.push(['parent', { to: null }]);
    }
  }
  if (patch.archived !== undefined && patch.archived !== task.archived) {
    data.archived = patch.archived;
    activities.push([patch.archived ? 'archived' : 'unarchived', {}]);
  }

  if (Object.keys(data).length) {
    await prisma.task.update({ where: { id: taskId }, data });
    // Keep subtasks in the same list as their parent.
    if (data.listId) {
      const subs = await prisma.task.findMany({ where: { parentId: taskId }, include: { status: true } });
      if (subs.length) {
        const statuses = await effectiveStatuses(data.listId as string);
        for (const s of subs) {
          await prisma.task.update({
            where: { id: s.id },
            data: { listId: data.listId as string, statusId: remapStatus(s.status, statuses).id },
          });
        }
      }
    }
  }
  for (const [type, d] of activities) await logActivity(taskId, userId, type, d);
  // Repeating tasks roll over to their next occurrence when completed.
  let recurredTo: string | null = null;
  const rule = parseJSON<Recurrence | null>((data.recurrence as string | undefined) ?? task.recurrence ?? 'null', null);
  if (becameDone && rule && rule.on !== 'schedule') recurredTo = await recur(taskId, userId);
  // A due date landing inside the next 24h gets its reminder from the worker right away.
  const newDue = data.dueDate as Date | null | undefined;
  if (newDue && newDue.getTime() - Date.now() < 24 * 3600 * 1000) {
    await enqueue('due-reminders', {}, { jobId: `due-${taskId}-${newDue.getTime()}` });
  }
  if (notes.length) {
    const audience = await taskAudience(taskId);
    for (const n of notes) {
      await notifyUsers({ workspaceId: task.workspaceId, actorId: userId, taskId, type: n.type, text: n.text, userIds: audience });
    }
  }
  // Let automations react (after everything above is saved).
  const ev = (type: string, d: Record<string, unknown>) => emitTaskEvent({ type, taskId, workspaceId: task.workspaceId, actorId: userId, data: d, depth: ctx.depth ?? 0 });
  if (data.statusId && data.statusId !== task.statusId && !recurredTo) {
    const s = await prisma.status.findUnique({ where: { id: data.statusId as string } });
    if (s) await ev('status_changed', { from: task.status.name, to: s.name, toType: s.type });
  }
  if ('priority' in data) await ev('priority_changed', { to: data.priority ?? null });
  if (data.listId && data.listId !== task.listId) await ev('task_moved', { from: task.listId, to: data.listId });
  return { workspaceId: task.workspaceId, changed: Object.keys(data), recurredTo };
}

/* ----------------------------- Repeating tasks ----------------------------- */

export interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  /** weekly only: 0 = Sunday … 6 = Saturday */
  weekdays?: number[];
  /** 'done': next occurrence when completed; 'schedule': when the due date passes, whatever the status. */
  on: 'done' | 'schedule';
  /** Create a new task for the next occurrence instead of reopening this one. */
  createNew?: boolean;
  until?: string | null;
}

const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

export function nextOccurrence(from: Date, r: Recurrence): Date {
  const n = Math.max(1, Math.round(r.interval || 1));
  const d = new Date(from);
  switch (r.freq) {
    case 'daily':
      d.setDate(d.getDate() + n);
      break;
    case 'weekly': {
      const days = (r.weekdays ?? []).filter((x) => x >= 0 && x <= 6);
      if (days.length) {
        // Next selected weekday; after the last one of the week, jump `interval` weeks.
        for (let i = 1; i <= 7; i++) {
          const x = new Date(from);
          x.setDate(x.getDate() + i);
          if (days.includes(x.getDay())) {
            if (x.getDay() <= from.getDay() || i === 7) x.setDate(x.getDate() + 7 * (n - 1));
            return x;
          }
        }
      }
      d.setDate(d.getDate() + 7 * n);
      break;
    }
    case 'monthly': {
      const day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + n);
      d.setDate(Math.min(day, daysIn(d.getFullYear(), d.getMonth())));
      break;
    }
    case 'yearly':
      d.setFullYear(d.getFullYear() + n);
      break;
  }
  return d;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function describeRecurrence(r: Recurrence) {
  const n = Math.max(1, r.interval || 1);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (r.freq === 'weekly' && r.weekdays?.length) s += ` on ${r.weekdays.map((d) => WEEKDAYS[d]).join(', ')}`;
  return s;
}

/**
 * Roll a repeating task over: either reopen it with shifted dates (ClickUp's default) or create the
 * next occurrence as a new task. Returns the id of the task carrying the next occurrence.
 */
export async function recur(taskId: string, actorId: string | null, opts: { forceNew?: boolean } = {}): Promise<string | null> {
  const t = await prisma.task.findUnique({
    where: { id: taskId },
    include: { checklists: { include: { items: true } }, assignees: true, tags: true, fieldValues: true },
  });
  const r = t ? parseJSON<Recurrence | null>(t.recurrence ?? 'null', null) : null;
  if (!t || !r) return null;
  const anchor = t.dueDate ?? t.startDate;
  let nextDue: Date | null = null;
  let nextStart: Date | null = null;
  if (t.dueDate) nextDue = nextOccurrence(t.dueDate, r);
  if (t.startDate) nextStart = t.dueDate ? new Date(t.startDate.getTime() + (nextDue!.getTime() - t.dueDate.getTime())) : nextOccurrence(t.startDate, r);
  if (!anchor) {
    nextDue = nextOccurrence(new Date(), r);
    nextDue.setHours(17, 0, 0, 0);
  }
  const actor = actorId ?? t.creatorId;
  if (r.until && (nextDue ?? nextStart)! > new Date(r.until)) {
    await logActivity(t.id, actor, 'recurrence_ended', {});
    return null;
  }
  const statuses = await effectiveStatuses(t.listId);
  const first = statuses.find((s) => s.type === 'open') ?? statuses[0];
  if (r.createNew || opts.forceNew) {
    const seq = await nextSeq(t.workspaceId);
    const copy = await prisma.task.create({
      data: {
        seq,
        workspaceId: t.workspaceId,
        listId: t.listId,
        parentId: t.parentId,
        name: t.name,
        description: t.description,
        statusId: first.id,
        priority: t.priority,
        startDate: nextStart,
        dueDate: nextDue,
        startDateTime: t.startDateTime,
        dueDateTime: t.dueDateTime,
        timeEstimate: t.timeEstimate,
        points: t.points,
        order: t.order + 0.001,
        creatorId: actor,
        recurrence: t.recurrence,
        typeId: t.typeId,
        assignees: { create: t.assignees.map((a) => ({ userId: a.userId })) },
        tags: { create: t.tags.map((x) => ({ tagId: x.tagId })) },
        fieldValues: { create: t.fieldValues.map((v) => ({ fieldId: v.fieldId, value: v.value })) },
        watchers: { create: [...new Set([actor, ...t.assignees.map((a) => a.userId)])].map((userId) => ({ userId })) },
      },
    });
    for (const c of t.checklists)
      await prisma.checklist.create({
        data: { taskId: copy.id, name: c.name, order: c.order, items: { create: c.items.map((i) => ({ name: i.name, order: i.order, assigneeId: i.assigneeId })) } },
      });
    // The rule moves to the new occurrence so it isn't duplicated again.
    await prisma.task.update({ where: { id: t.id }, data: { recurrence: null } });
    await logActivity(copy.id, actor, 'created', { recurringFrom: t.name });
    await logActivity(t.id, actor, 'recurred', { due: nextDue, newTask: copy.id });
    return copy.id;
  }
  await prisma.task.update({ where: { id: t.id }, data: { statusId: first.id, closedAt: null, dueDate: nextDue, startDate: nextStart, remindedDueAt: null } });
  await prisma.checklistItem.updateMany({ where: { checklist: { taskId: t.id } }, data: { resolved: false } });
  await logActivity(t.id, actor, 'recurred', { due: nextDue, status: first.name });
  return t.id;
}

export function broadcastTask(workspaceId: string, taskIds: string[], socketId?: string, hierarchy = false) {
  const keys: (string | null)[][] = [['tasks'], ['home'], ...taskIds.map((id) => ['task', id])];
  if (hierarchy) keys.push(['bootstrap', workspaceId]);
  invalidate(workspaceId, keys, socketId);
}

export async function nextSeq(workspaceId: string) {
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { taskSeq: { increment: 1 } } });
  return ws.taskSeq;
}

/** People @mentioned in rich text; mentioning a team (`group:<id>`) mentions all its members. */
export async function mentionIds(html: string): Promise<string[]> {
  const ids = new Set<string>();
  const groups: string[] = [];
  const re = /data-id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1].startsWith('group:')) groups.push(m[1].slice(6));
    else ids.add(m[1]);
  }
  if (groups.length) {
    const members = await prisma.userGroupMember.findMany({ where: { groupId: { in: groups } }, select: { userId: true } });
    members.forEach((x) => ids.add(x.userId));
  }
  return [...ids];
}

export { htmlToText };

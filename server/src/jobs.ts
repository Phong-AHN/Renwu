/* Background jobs executed by the worker process (src/worker.ts). */
import { prisma } from './lib/core.js';
import { invalidate } from './lib/realtime.js';
import { notifyUsers, recur } from './lib/tasks.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/**
 * Notify assignees about tasks due within 24h or recently overdue.
 * Each task is reminded once per due date (`remindedDueAt` re-arms when the due date changes).
 */
export async function runDueReminders() {
  const now = Date.now();
  const tasks = await prisma.task.findMany({
    where: {
      archived: false,
      dueDate: { not: null, lte: new Date(now + DAY) },
      status: { type: { notIn: ['done', 'closed'] } },
      assignees: { some: {} },
    },
    select: {
      id: true,
      workspaceId: true,
      dueDate: true,
      remindedDueAt: true,
      assignees: { select: { userId: true } },
    },
    take: 1000,
  });
  let sent = 0;
  for (const t of tasks) {
    const due = t.dueDate!;
    if (t.remindedDueAt?.getTime() === due.getTime()) continue;
    // Don't dig up long-forgotten overdue work; just mark it as handled.
    if (due.getTime() < now - 7 * DAY) {
      await markReminded(t.id, due);
      continue;
    }
    const hours = Math.max(1, Math.round((due.getTime() - now) / HOUR));
    const overdue = due.getTime() <= now;
    const text = overdue ? 'This task is overdue' : `This task is due in ${hours} hour${hours === 1 ? '' : 's'}`;
    await notifyUsers({
      workspaceId: t.workspaceId,
      actorId: null,
      taskId: t.id,
      type: overdue ? 'overdue' : 'due_soon',
      text,
      userIds: t.assignees.map((a) => a.userId),
    });
    await markReminded(t.id, due);
    sent++;
  }
  return { scanned: tasks.length, sent };
}

// Raw update so the reminder bookkeeping doesn't bump the task's updatedAt.
const markReminded = (id: string, due: Date) => prisma.$executeRaw`UPDATE "Task" SET "remindedDueAt" = ${due} WHERE "id" = ${id}`;

/** Auto-stop timers that were left running for more than 12 hours. */
export async function stopStaleTimers() {
  const cap = 12 * HOUR;
  const stale = await prisma.timeEntry.findMany({
    where: { endedAt: null, startedAt: { lt: new Date(Date.now() - cap) } },
    include: { task: { select: { workspaceId: true } } },
  });
  for (const e of stale) {
    await prisma.timeEntry.update({
      where: { id: e.id },
      data: { endedAt: new Date(e.startedAt.getTime() + cap), duration: cap / 1000, description: e.description || 'Auto-stopped after 12h' },
    });
    invalidate(e.task.workspaceId, [['time'], ['task', e.taskId], ['tasks']]);
  }
  return { stopped: stale.length };
}

/** Repeating tasks set to "on schedule": once the due date passes, create the next occurrence. */
export async function runScheduledRecurrence() {
  const due = await prisma.task.findMany({
    where: { archived: false, recurrence: { contains: '"on":"schedule"' }, dueDate: { lte: new Date() } },
    select: { id: true, workspaceId: true },
    take: 500,
  });
  let created = 0;
  for (const t of due) {
    const next = await recur(t.id, null, { forceNew: true });
    if (next) {
      created++;
      invalidate(t.workspaceId, [['tasks'], ['home'], ['task', t.id], ['bootstrap', t.workspaceId]]);
    }
  }
  return { scanned: due.length, created };
}

/** Personal reminders whose time has come. */
export async function runReminders() {
  const due = await prisma.reminder.findMany({ where: { notified: false, done: false, remindAt: { lte: new Date() } }, take: 500 });
  for (const r of due) {
    await notifyUsers({ workspaceId: r.workspaceId, actorId: null, taskId: r.taskId, type: 'reminder', text: `Reminder: ${r.text}`, userIds: [r.userId] });
    await prisma.reminder.update({ where: { id: r.id }, data: { notified: true } });
    invalidate(r.workspaceId, [['reminders']]);
  }
  return { sent: due.length };
}

/** Housekeeping: drop old cleared/read notifications. */
export async function cleanup() {
  const now = Date.now();
  const cleared = await prisma.notification.deleteMany({ where: { cleared: true, createdAt: { lt: new Date(now - 30 * DAY) } } });
  const read = await prisma.notification.deleteMany({ where: { read: true, createdAt: { lt: new Date(now - 90 * DAY) } } });
  return { deleted: cleared.count + read.count };
}

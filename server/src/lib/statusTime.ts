/*
 * Time in Status, from the status changes recorded in a task's activity:
 * created → (status A) → change → (status B) → … → now. Used by the task panel and the
 * Time in status / Cycle time / Lead time dashboard widgets.
 */
import type { Status } from '@prisma/client';
import { prisma, parseJSON } from './core.js';
import { effectiveStatuses } from './tasks.js';

export interface StatusInterval {
  name: string;
  color: string;
  type: string;
  from: Date;
  to: Date | null; // null = current status
}

type TaskRow = { id: string; listId: string; createdAt: Date; status: { name: string; color: string; type: string } };

export async function statusIntervals(tasks: TaskRow[]) {
  const out = new Map<string, StatusInterval[]>();
  if (!tasks.length) return out;
  const acts = await prisma.activity.findMany({
    where: { taskId: { in: tasks.map((t) => t.id) }, type: 'status' },
    orderBy: { createdAt: 'asc' },
    select: { taskId: true, createdAt: true, data: true },
  });
  const byTask = new Map<string, typeof acts>();
  for (const a of acts) byTask.set(a.taskId, [...(byTask.get(a.taskId) ?? []), a]);
  // Status type by name, per List (statuses are per Space/List).
  const setCache = new Map<string, Promise<Status[]>>();
  const typeOf = async (listId: string, name: string, fallback: string) => {
    if (!setCache.has(listId)) setCache.set(listId, effectiveStatuses(listId).catch(() => []));
    return (await setCache.get(listId)!).find((s) => s.name.toLowerCase() === name.toLowerCase())?.type ?? fallback;
  };
  for (const t of tasks) {
    const changes = (byTask.get(t.id) ?? []).map((a) => ({ at: a.createdAt, d: parseJSON<{ from?: { name: string; color: string }; to?: { name: string; color: string } }>(a.data, {}) }));
    const list: StatusInterval[] = [];
    let cur = changes[0]?.d.from ?? { name: t.status.name, color: t.status.color };
    let start = t.createdAt;
    for (const c of changes) {
      if (c.at < start) continue;
      list.push({ name: cur.name, color: cur.color, type: await typeOf(t.listId, cur.name, 'open'), from: start, to: c.at });
      cur = c.d.to ?? cur;
      start = c.at;
    }
    list.push({ name: t.status.name, color: t.status.color, type: t.status.type, from: start, to: null });
    out.set(t.id, list);
  }
  return out;
}

const secs = (i: StatusInterval, now: number) => Math.max(0, Math.round(((i.to?.getTime() ?? now) - i.from.getTime()) / 1000));

/** Total time per status for one task (statuses visited several times are added up). */
export function totalsFor(intervals: StatusInterval[], now = Date.now()) {
  const m = new Map<string, { name: string; color: string; type: string; seconds: number; current: boolean; visits: number }>();
  for (const i of intervals) {
    const k = i.name.toLowerCase();
    const e = m.get(k) ?? { name: i.name, color: i.color, type: i.type, seconds: 0, current: false, visits: 0 };
    e.seconds += secs(i, now);
    e.visits++;
    if (!i.to) e.current = true;
    m.set(k, e);
  }
  return [...m.values()];
}

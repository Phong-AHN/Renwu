import { Queue, type JobsOptions } from 'bullmq';
import { createRedis, hasRedis } from './redis.js';

export const QUEUE_NAME = 'renwu-jobs';

export type JobName = 'due-reminders' | 'stale-timers' | 'cleanup' | 'recurring' | 'automation-due' | 'reminders';

let queue: Queue | null = null;

export function getQueue(): Queue | null {
  if (!hasRedis()) return null;
  queue ??= new Queue(QUEUE_NAME, { connection: createRedis() });
  return queue;
}

/** Enqueue a background job. Returns false when no Redis is configured (local dev without a worker). */
export async function enqueue(name: JobName, data: Record<string, unknown> = {}, opts: JobsOptions = {}) {
  const q = getQueue();
  if (!q) return false;
  try {
    await q.add(name, data, { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: 200, removeOnFail: 500, ...opts });
    return true;
  } catch (e) {
    console.error('[queue] enqueue failed', name, e);
    return false;
  }
}

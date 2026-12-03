/* Renwu background worker: BullMQ consumer + job schedulers. Run with `npm run worker -w server`. */
import http from 'http';
import { Worker } from 'bullmq';
import { Emitter } from '@socket.io/redis-emitter';
import { prisma } from './lib/core.js';
import { createRedis, hasRedis } from './lib/redis.js';
import { setEmitter } from './lib/realtime.js';
import { QUEUE_NAME, getQueue, type JobName } from './lib/queue.js';
import { cleanup, runDueReminders, runReminders, runScheduledRecurrence, stopStaleTimers } from './jobs.js';
import { registerWebhooks } from './lib/outbound.js';
import { registerPush } from './lib/push.js';
import { registerAutomations, runDueAutomations } from './lib/automations.js';

// Changes made by worker jobs (e.g. repeating tasks) can trigger automations too.
registerAutomations();
registerWebhooks();
registerPush();

if (!hasRedis()) {
  console.log('[worker] REDIS_URL is not set — nothing to do. Exiting.');
  process.exit(0);
}

// Socket.IO events emitted from here reach browsers through the web process's Redis adapter.
setEmitter(new Emitter(createRedis()));

// On a fresh deploy the web service applies migrations; wait for the schema before taking jobs.
for (let attempt = 1; ; attempt++) {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "Task" LIMIT 1`;
    break;
  } catch {
    if (attempt === 1) console.log('[worker] waiting for database migrations…');
    if (attempt >= 60) throw new Error('Database schema not available after 5 minutes');
    await new Promise((r) => setTimeout(r, 5000));
  }
}

const queue = getQueue()!;
const retry = { attempts: 3, backoff: { type: 'exponential' as const, delay: 10_000 }, removeOnComplete: 200, removeOnFail: 500 };
await queue.upsertJobScheduler('due-reminders', { every: 5 * 60 * 1000 }, { name: 'due-reminders', opts: retry });
await queue.upsertJobScheduler('stale-timers', { every: 15 * 60 * 1000 }, { name: 'stale-timers', opts: retry });
await queue.upsertJobScheduler('cleanup', { pattern: '0 3 * * *' }, { name: 'cleanup', opts: retry });
await queue.upsertJobScheduler('recurring', { every: 15 * 60 * 1000 }, { name: 'recurring', opts: retry });
await queue.upsertJobScheduler('automation-due', { every: 5 * 60 * 1000 }, { name: 'automation-due', opts: retry });
await queue.upsertJobScheduler('reminders', { every: 60 * 1000 }, { name: 'reminders', opts: retry });

const handlers: Record<JobName, () => Promise<unknown>> = {
  'due-reminders': runDueReminders,
  'stale-timers': stopStaleTimers,
  cleanup,
  recurring: runScheduledRecurrence,
  'automation-due': runDueAutomations,
  reminders: runReminders,
};

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    const run = handlers[job.name as JobName];
    if (!run) throw new Error(`Unknown job ${job.name}`);
    return run();
  },
  { connection: createRedis(), concurrency: 2 },
);

worker.on('ready', () => console.log(`[worker] listening on queue "${QUEUE_NAME}"`));
worker.on('completed', (job, result) => console.log(`[worker] ${job.name} done`, JSON.stringify(result)));
worker.on('failed', (job, err) => console.error(`[worker] ${job?.name} failed:`, err.message));
worker.on('error', (err) => console.error('[worker] error', err.message));

// Run the reminder scan once at boot so a fresh deploy catches up immediately.
await queue.add('due-reminders', {}, retry);

// Tiny health endpoint so the platform can probe the worker like any other service.
let health: http.Server | null = null;
if (process.env.PORT) {
  health = http
    .createServer(async (_req, res) => {
      const counts = await queue.getJobCounts('waiting', 'active', 'failed', 'delayed').catch(() => null);
      res.writeHead(counts ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: !!counts, role: 'worker', queue: counts }));
    })
    .listen(Number(process.env.PORT), () => console.log(`[worker] health on :${process.env.PORT}`));
}

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, shutting down`);
  health?.close();
  await worker.close();
  await queue.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

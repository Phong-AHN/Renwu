import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { ZodError } from 'zod';
import { HttpError, prisma, requireAuth } from './lib/core.js';
import { hasRedis } from './lib/redis.js';
import { initRealtime } from './lib/realtime.js';
import authRoutes from './routes/auth.js';
import workspaceRoutes from './routes/workspaces.js';
import hierarchyRoutes from './routes/hierarchy.js';
import taskRoutes, { UPLOAD_DIR } from './routes/tasks.js';
import collabRoutes from './routes/collab.js';
import contentRoutes from './routes/content.js';
import importRoutes, { failInterruptedImports } from './routes/imports.js';
import libraryRoutes from './routes/library.js';
import automationRoutes from './routes/automations.js';
import sharingRoutes, { publicRouter } from './routes/sharing.js';
import formRoutes, { publicForms } from './routes/forms.js';
import planningRoutes from './routes/planning.js';
import accountRoutes from './routes/account.js';
import whiteboardRoutes from './routes/whiteboards.js';
import geoRoutes from './routes/geo.js';
import calendarRoutes, { publicCalendar } from './routes/calendar.js';
import { flushCollab } from './lib/collab.js';
import { registerWebhooks } from './lib/outbound.js';
import { registerPush } from './lib/push.js';
import { registerAutomations } from './lib/automations.js';
import { purgeExpiredTrash } from './lib/trash.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // behind Railway's edge proxy
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: 'up', redis: hasRedis() ? 'configured' : 'off', time: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, db: 'down' });
  }
});
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));
app.use('/api/auth', authRoutes);
// Read-only public share links (no account needed).
app.use('/api/public', publicRouter, publicForms, publicCalendar);
app.use('/api/workspaces', requireAuth, workspaceRoutes);
registerAutomations();
registerWebhooks();
registerPush();
app.use('/api', requireAuth, libraryRoutes, automationRoutes, sharingRoutes, formRoutes, planningRoutes, accountRoutes, whiteboardRoutes, geoRoutes, calendarRoutes, hierarchyRoutes, taskRoutes, collabRoutes, contentRoutes, importRoutes);

// Trash items expire after 30 days. Purged here (not in the worker) because files live on this service's volume.
const purge = () => purgeExpiredTrash().then((n) => n && console.log(`[trash] purged ${n} expired item(s)`)).catch((e) => console.error('[trash] purge failed', e));
setTimeout(purge, 60_000).unref();
setInterval(purge, 6 * 3600_000).unref();
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));

// Serve the built client (production) from the same origin.
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  // Hashed assets can be cached forever; index.html must always be revalidated.
  app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return res.status(400).json({ error: first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input' });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  const e = err as { code?: string; message?: string };
  if (e?.code === 'P2025') return res.status(404).json({ error: 'Not found' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

await failInterruptedImports().catch((e) => console.error('[import] cleanup failed', e));

const server = http.createServer(app);
initRealtime(server);
server.listen(PORT, () => {
  console.log(`Renwu API listening on http://localhost:${PORT}`);
});

const shutdown = (signal: string) => {
  console.log(`${signal} received, shutting down`);
  void flushCollab().finally(() => server.close(() => void prisma.$disconnect().finally(() => process.exit(0))));
  setTimeout(() => process.exit(0), 8000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

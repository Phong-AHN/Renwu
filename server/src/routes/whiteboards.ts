import { Router } from 'express';
import { z } from 'zod';
import { prisma, notFound, parseJSON, userSelect } from '../lib/core.js';
import { authorize, requireMember, visibleSpaceIds } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { resetCollab } from '../lib/collab.js';

const router = Router();
const out = (w: { preview: string; ydoc?: unknown; [k: string]: unknown }) => {
  const { ydoc: _y, preview, ...rest } = w;
  return { ...rest, preview: parseJSON<unknown[]>(preview, []) };
};

router.get('/whiteboards', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  const me = await requireMember(req.userId, workspaceId, { notGuest: true });
  const visible = await visibleSpaceIds(req.userId, workspaceId, me.role);
  const rows = await prisma.whiteboard.findMany({
    where: { workspaceId, archived: false, ...(visible ? { OR: [{ spaceId: null }, { spaceId: { in: visible } }] } : {}) },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, name: true, spaceId: true, preview: true, creatorId: true, createdAt: true, updatedAt: true },
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.creatorId))] } }, select: userSelect });
  res.json(rows.map((r) => ({ ...out(r), creator: users.find((u) => u.id === r.creatorId) ?? null })));
});

router.post('/whiteboards', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), name: z.string().trim().min(1).max(200).default('Untitled whiteboard'), spaceId: z.string().nullable().optional() }).parse(req.body);
  await requireMember(req.userId, body.workspaceId, { notGuest: true });
  if (body.spaceId) await authorize(req.userId, 'space', body.spaceId);
  const w = await prisma.whiteboard.create({ data: { workspaceId: body.workspaceId, name: body.name, spaceId: body.spaceId ?? null, creatorId: req.userId } });
  invalidate(body.workspaceId, [['whiteboards', body.workspaceId]], req.socketId);
  res.json(out(w));
});

router.get('/whiteboards/:id', async (req, res) => {
  await authorize(req.userId, 'whiteboard', req.params.id);
  const w = await prisma.whiteboard.findUnique({ where: { id: req.params.id } });
  if (!w) throw notFound('Whiteboard');
  res.json(out(w));
});

router.patch('/whiteboards/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'whiteboard', req.params.id);
  const body = z.object({ name: z.string().trim().min(1).max(200).optional(), spaceId: z.string().nullable().optional(), archived: z.boolean().optional() }).parse(req.body);
  if (body.spaceId) await authorize(req.userId, 'space', body.spaceId);
  const w = await prisma.whiteboard.update({ where: { id: req.params.id }, data: body });
  invalidate(workspaceId, [['whiteboards', workspaceId], ['whiteboard', w.id]], req.socketId);
  res.json(out(w));
});

router.delete('/whiteboards/:id', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'whiteboard', req.params.id);
  await prisma.whiteboard.delete({ where: { id: req.params.id } });
  await resetCollab('whiteboard', req.params.id); // closes the live session for anyone still on the board
  invalidate(workspaceId, [['whiteboards', workspaceId], ['whiteboard', req.params.id]], req.socketId);
  res.json({ ok: true });
});

export default router;

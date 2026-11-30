import { Router } from 'express';
import { z } from 'zod';
import { prisma, notFound, parseJSON } from '../lib/core.js';
import { authorize, type EntityKind } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { ACTIONS, CONDITIONS, TRIGGERS } from '../lib/automations.js';

const router = Router();
const scopes = ['workspace', 'space', 'folder', 'list'] as const;

const ruleSchema = <T extends readonly [string, ...string[]]>(types: T) => z.object({ type: z.enum(types) }).passthrough();
const bodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  trigger: ruleSchema(TRIGGERS),
  conditions: z.array(ruleSchema(CONDITIONS)).max(10).default([]),
  actions: z.array(ruleSchema(ACTIONS)).min(1, 'Add at least one action').max(10),
});

const out = (a: { trigger: string; conditions: string; actions: string; [k: string]: unknown }) => ({
  ...a,
  trigger: parseJSON(a.trigger, {}),
  conditions: parseJSON(a.conditions, []),
  actions: parseJSON(a.actions, []),
});

/** Automations that apply to a location: its own plus those inherited from parent locations. */
router.get('/automations', async (req, res) => {
  const scopeType = String(req.query.scopeType) as (typeof scopes)[number];
  const scopeId = String(req.query.scopeId);
  if (!scopes.includes(scopeType)) throw notFound('Location');
  const workspaceId = await authorize(req.userId, scopeType as EntityKind, scopeId);
  const chain: { scopeType: string; scopeId: string }[] = [{ scopeType: 'workspace', scopeId: workspaceId }];
  if (scopeType === 'space') chain.push({ scopeType, scopeId });
  if (scopeType === 'folder') {
    const f = await prisma.folder.findUniqueOrThrow({ where: { id: scopeId } });
    chain.push({ scopeType: 'space', scopeId: f.spaceId }, { scopeType, scopeId });
  }
  if (scopeType === 'list') {
    const l = await prisma.list.findUniqueOrThrow({ where: { id: scopeId } });
    chain.push({ scopeType: 'space', scopeId: l.spaceId });
    if (l.folderId) chain.push({ scopeType: 'folder', scopeId: l.folderId });
    chain.push({ scopeType, scopeId });
  }
  const rows = await prisma.automation.findMany({
    where: { workspaceId, OR: chain.map((c) => (c.scopeType === 'workspace' ? { scopeType: 'workspace' } : c)) },
    orderBy: { createdAt: 'asc' },
  });
  res.json(rows.map((r) => ({ ...out(r), inherited: !(r.scopeType === scopeType && (r.scopeType === 'workspace' || r.scopeId === scopeId)) })));
});

router.post('/automations', async (req, res) => {
  const body = bodySchema.extend({ scopeType: z.enum(scopes), scopeId: z.string() }).parse(req.body);
  const workspaceId = await authorize(req.userId, body.scopeType as EntityKind, body.scopeId, { manage: true });
  const a = await prisma.automation.create({
    data: {
      workspaceId,
      scopeType: body.scopeType,
      scopeId: body.scopeType === 'workspace' ? workspaceId : body.scopeId,
      name: body.name,
      enabled: body.enabled,
      trigger: JSON.stringify(body.trigger),
      conditions: JSON.stringify(body.conditions),
      actions: JSON.stringify(body.actions),
      creatorId: req.userId,
    },
  });
  invalidate(workspaceId, [['automations']], req.socketId);
  res.json(out(a));
});

async function automationFor(userId: string, id: string) {
  const a = await prisma.automation.findUnique({ where: { id } });
  if (!a) throw notFound('Automation');
  await authorize(userId, a.scopeType as EntityKind, a.scopeId, { manage: true });
  return a;
}

router.patch('/automations/:id', async (req, res) => {
  const a = await automationFor(req.userId, req.params.id);
  const body = bodySchema.partial().parse(req.body);
  const updated = await prisma.automation.update({
    where: { id: a.id },
    data: {
      name: body.name,
      enabled: body.enabled,
      trigger: body.trigger ? JSON.stringify(body.trigger) : undefined,
      conditions: body.conditions ? JSON.stringify(body.conditions) : undefined,
      actions: body.actions ? JSON.stringify(body.actions) : undefined,
    },
  });
  invalidate(a.workspaceId, [['automations']], req.socketId);
  res.json(out(updated));
});

router.delete('/automations/:id', async (req, res) => {
  const a = await automationFor(req.userId, req.params.id);
  await prisma.automation.delete({ where: { id: a.id } });
  invalidate(a.workspaceId, [['automations']], req.socketId);
  res.json({ ok: true });
});

router.get('/automations/:id/runs', async (req, res) => {
  const a = await prisma.automation.findUnique({ where: { id: req.params.id } });
  if (!a) throw notFound('Automation');
  await authorize(req.userId, a.scopeType as EntityKind, a.scopeId);
  const runs = await prisma.automationRun.findMany({ where: { automationId: a.id, NOT: { message: 'conditions not met' } }, orderBy: { createdAt: 'desc' }, take: 50 });
  const tasks = await prisma.task.findMany({ where: { id: { in: runs.map((r) => r.taskId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
  res.json(runs.map((r) => ({ ...r, task: tasks.find((t) => t.id === r.taskId) ?? null })));
});

export default router;

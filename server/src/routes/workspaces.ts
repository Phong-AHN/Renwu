import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma, userSelect, parseJSON, badRequest, forbidden } from '../lib/core.js';
import { authorize, requireMember } from '../lib/access.js';
import { invalidate, joinUserToWorkspace } from '../lib/realtime.js';

const router = Router();

export const DEFAULT_STATUSES = [
  { name: 'TO DO', color: '#87909E', type: 'open' },
  { name: 'IN PROGRESS', color: '#5F55EE', type: 'active' },
  { name: 'COMPLETE', color: '#008844', type: 'closed' },
];

export async function createSpace(
  workspaceId: string,
  data: { name: string; color?: string; icon?: string | null; private?: boolean; description?: string | null },
  statuses = DEFAULT_STATUSES,
  withDefaultList = true,
) {
  const last = await prisma.space.findFirst({ where: { workspaceId }, orderBy: { order: 'desc' } });
  const space = await prisma.space.create({
    data: {
      workspaceId,
      name: data.name,
      color: data.color || '#7B68EE',
      icon: data.icon ?? null,
      private: data.private ?? false,
      description: data.description ?? null,
      order: (last?.order ?? 0) + 1000,
    },
  });
  await prisma.status.createMany({
    data: statuses.map((s, i) => ({ ...s, spaceId: space.id, order: i })),
  });
  if (withDefaultList) {
    await prisma.list.create({ data: { spaceId: space.id, name: 'List', order: 1000 } });
  }
  return space;
}

export async function createWorkspaceWithDefaults(userId: string, name: string, color = '#7B68EE') {
  const ws = await prisma.workspace.create({
    data: {
      name,
      color,
      prefix: name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'TF',
      members: { create: { userId, role: 'owner' } },
    },
  });
  await createSpace(ws.id, { name: 'Team Space', color: '#7B68EE' });
  await prisma.chatChannel.create({ data: { workspaceId: ws.id, name: 'general', description: 'Company-wide chat' } });
  joinUserToWorkspace(userId, ws.id);
  return ws;
}

router.get('/', async (req, res) => {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: req.userId },
    include: { workspace: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json(memberships.map((m) => ({ ...m.workspace, role: m.role })));
});

router.post('/', async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1), color: z.string().optional() }).parse(req.body);
  const ws = await createWorkspaceWithDefaults(req.userId, body.name, body.color);
  res.json({ ...ws, role: 'owner' });
});

/** Everything the app shell needs for a workspace in one round-trip. */
router.get('/:id/bootstrap', async (req, res) => {
  const workspaceId = req.params.id;
  const me = await requireMember(req.userId, workspaceId);
  const [workspace, members, spaces, counts, tags, fields, favorites] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId } }),
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: userSelect } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.space.findMany({
      where: { workspaceId, archived: false },
      orderBy: { order: 'asc' },
      include: {
        statuses: { orderBy: { order: 'asc' } },
        folders: {
          where: { archived: false },
          orderBy: { order: 'asc' },
          include: {
            lists: { where: { archived: false }, orderBy: { order: 'asc' }, include: { statuses: { orderBy: { order: 'asc' } } } },
          },
        },
        lists: {
          where: { folderId: null, archived: false },
          orderBy: { order: 'asc' },
          include: { statuses: { orderBy: { order: 'asc' } } },
        },
      },
    }),
    prisma.task.groupBy({
      by: ['listId'],
      where: { workspaceId, archived: false, parentId: null, status: { type: { not: 'closed' } } },
      _count: { _all: true },
    }),
    prisma.tag.findMany({ where: { workspaceId }, orderBy: { name: 'asc' } }),
    prisma.customField.findMany({ where: { workspaceId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.favorite.findMany({ where: { workspaceId, userId: req.userId }, orderBy: { order: 'asc' } }),
  ]);
  const countMap = Object.fromEntries(counts.map((c) => [c.listId, c._count._all]));
  // Resolve names for favorites that live outside the space tree.
  const idsOf = (type: string) => favorites.filter((f) => f.type === type).map((f) => f.entityId);
  const [favDocs, favDashboards, favTasks, favGoals] = await Promise.all([
    prisma.doc.findMany({ where: { id: { in: idsOf('doc') } }, select: { id: true, title: true, icon: true } }),
    prisma.dashboard.findMany({ where: { id: { in: idsOf('dashboard') } }, select: { id: true, name: true } }),
    prisma.task.findMany({ where: { id: { in: idsOf('task') } }, select: { id: true, name: true, status: { select: { color: true } } } }),
    prisma.goal.findMany({ where: { id: { in: idsOf('goal') } }, select: { id: true, name: true, color: true } }),
  ]);
  const favoriteNames: Record<string, { name: string; icon?: string | null; color?: string }> = {};
  favDocs.forEach((d) => (favoriteNames[d.id] = { name: d.title, icon: d.icon }));
  favDashboards.forEach((d) => (favoriteNames[d.id] = { name: d.name }));
  favTasks.forEach((t) => (favoriteNames[t.id] = { name: t.name, color: t.status.color }));
  favGoals.forEach((g) => (favoriteNames[g.id] = { name: g.name, color: g.color }));
  const withCount = <T extends { id: string }>(l: T) => ({ ...l, taskCount: countMap[l.id] ?? 0 });
  res.json({
    workspace,
    role: me.role,
    members: members.map((m) => ({ ...m.user, role: m.role })),
    spaces: spaces.map((s) => ({
      ...s,
      folders: s.folders.map((f) => ({ ...f, lists: f.lists.map(withCount) })),
      lists: s.lists.map(withCount),
    })),
    tags,
    customFields: fields.map((f) => ({ ...f, config: parseJSON(f.config, {}) })),
    favorites: favorites.map((f) => ({ ...f, meta: favoriteNames[f.entityId] ?? null })),
  });
});

router.patch('/:id', async (req, res) => {
  await authorize(req.userId, 'workspace', req.params.id, { admin: true });
  const body = z
    .object({ name: z.string().trim().min(1).optional(), color: z.string().optional(), prefix: z.string().max(6).optional() })
    .parse(req.body);
  const ws = await prisma.workspace.update({ where: { id: req.params.id }, data: body });
  invalidate(ws.id, [['bootstrap', ws.id], ['workspaces']]);
  res.json(ws);
});

router.delete('/:id', async (req, res) => {
  const m = await requireMember(req.userId, req.params.id);
  if (m.role !== 'owner') throw forbidden('Only the owner can delete the workspace');
  await prisma.$transaction([
    prisma.task.deleteMany({ where: { workspaceId: req.params.id } }),
    prisma.workspace.delete({ where: { id: req.params.id } }),
  ]);
  res.json({ ok: true });
});

router.post('/:id/members', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  const body = z
    .object({
      email: z.string().trim().toLowerCase().email(),
      name: z.string().trim().optional(),
      role: z.enum(['admin', 'member', 'guest']).default('member'),
    })
    .parse(req.body);
  let user = await prisma.user.findUnique({ where: { email: body.email } });
  let tempPassword: string | undefined;
  if (!user) {
    tempPassword = 'password123';
    user = await prisma.user.create({
      data: {
        email: body.email,
        name: body.name || body.email.split('@')[0],
        passwordHash: await bcrypt.hash(tempPassword, 10),
        color: ['#FF5C93', '#0AB4FF', '#00B884', '#FFA12F', '#9B59B6'][Math.floor(Math.random() * 5)],
      },
    });
  }
  const exists = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
  });
  if (exists) throw badRequest('This person is already a member');
  await prisma.workspaceMember.create({ data: { workspaceId, userId: user.id, role: body.role } });
  joinUserToWorkspace(user.id, workspaceId);
  invalidate(workspaceId, [['bootstrap', workspaceId]]);
  res.json({ user: { id: user.id, name: user.name, email: user.email, color: user.color }, tempPassword });
});

router.patch('/:id/members/:userId', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  const { role } = z.object({ role: z.enum(['admin', 'member', 'guest']) }).parse(req.body);
  const target = await requireMember(req.params.userId, workspaceId);
  if (target.role === 'owner') throw badRequest("The owner's role cannot be changed");
  await prisma.workspaceMember.update({ where: { id: target.id }, data: { role } });
  invalidate(workspaceId, [['bootstrap', workspaceId]]);
  res.json({ ok: true });
});

router.delete('/:id/members/:userId', async (req, res) => {
  const workspaceId = req.params.id;
  const self = req.params.userId === req.userId;
  if (!self) await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  const target = await requireMember(req.params.userId, workspaceId);
  if (target.role === 'owner') throw badRequest('The owner cannot be removed');
  await prisma.workspaceMember.delete({ where: { id: target.id } });
  await prisma.taskAssignee.deleteMany({ where: { userId: req.params.userId, task: { workspaceId } } });
  invalidate(workspaceId, [['bootstrap', workspaceId], ['tasks']]);
  res.json({ ok: true });
});

export default router;

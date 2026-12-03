import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma, userSelect, parseJSON, badRequest, forbidden, notFound } from '../lib/core.js';
import { administersAllWorkspacesOf, authorize, requireMember, visibleSpaceIds } from '../lib/access.js';
import { invalidate, joinUserToWorkspace } from '../lib/realtime.js';
import { generateTempPassword } from '../lib/secrets.js';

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
      prefix: name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RW',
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
  const visible = await visibleSpaceIds(req.userId, workspaceId, me.role);
  const taskTypes = await prisma.taskType.findMany({ where: { workspaceId }, orderBy: { order: 'asc' } });
  const [workspace, members, spaces, counts, tags, fields, favorites] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId } }),
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { ...userSelect, placeholderOf: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.space.findMany({
      where: { workspaceId, archived: false, ...(visible ? { id: { in: visible } } : {}) },
      orderBy: { order: 'asc' },
      include: {
        members: { select: { userId: true } },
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
    prisma.customField.findMany({
      where: { workspaceId, ...(visible ? { OR: [{ spaceId: null }, { spaceId: { in: visible } }] } : {}) },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    }),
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
  const groups = await prisma.userGroup.findMany({ where: { workspaceId }, include: { members: { select: { userId: true } } }, orderBy: { name: 'asc' } });
  res.json({
    workspace,
    role: me.role,
    members: members.map(({ user: { placeholderOf, ...u }, role }) => ({ ...u, role, pending: placeholderOf === workspaceId })),
    spaces: spaces.map(({ members: shared, ...s }) => ({
      ...s,
      memberIds: shared.map((x) => x.userId),
      folders: s.folders.map((f) => ({ ...f, lists: f.lists.map(withCount) })),
      lists: s.lists.map(withCount),
    })),
    tags,
    taskTypes,
    customFields: fields.map((f) => ({ ...f, config: parseJSON(f.config, {}) })),
    favorites: favorites.map((f) => ({ ...f, meta: favoriteNames[f.entityId] ?? null })),
    groups: groups.map(({ members: m, ...g }) => ({ ...g, memberIds: m.map((x) => x.userId) })),
  });
});

/* ----------------------------- User groups ("Teams") ----------------------------- */

const groupBody = z.object({
  name: z.string().trim().min(1).max(60),
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'Handle: letters, numbers, - and _ (e.g. design-team)')
    .optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  memberIds: z.array(z.string()).max(500).optional(),
});
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'team';

/** Check the people first, so a bad request changes nothing. */
async function checkGroupMembers(workspaceId: string, memberIds: string[]) {
  const ids = [...new Set(memberIds)];
  const valid = await prisma.workspaceMember.count({ where: { workspaceId, userId: { in: ids } } });
  if (valid !== ids.length) throw badRequest('Everyone in a team must be a member of this workspace');
  return ids;
}

async function setGroupMembers(groupId: string, ids: string[]) {
  await prisma.userGroupMember.deleteMany({ where: { groupId } });
  await prisma.userGroupMember.createMany({ data: ids.map((userId) => ({ groupId, userId })), skipDuplicates: true });
}

router.post('/:id/groups', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  const body = groupBody.parse(req.body);
  const handle = body.handle ?? slug(body.name);
  if (await prisma.userGroup.findUnique({ where: { workspaceId_handle: { workspaceId, handle } } })) throw badRequest(`@${handle} is already used by another team`);
  const ids = await checkGroupMembers(workspaceId, body.memberIds ?? []);
  const g = await prisma.userGroup.create({ data: { workspaceId, name: body.name, handle, color: body.color ?? '#7B68EE' } });
  await setGroupMembers(g.id, ids);
  invalidate(workspaceId, [['bootstrap', workspaceId]]);
  res.json({ ...g, memberIds: body.memberIds ?? [] });
});

router.patch('/:id/groups/:gid', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  const g = await prisma.userGroup.findFirst({ where: { id: req.params.gid, workspaceId } });
  if (!g) throw notFound('Team');
  const body = groupBody.partial().parse(req.body);
  if (body.handle && body.handle !== g.handle && (await prisma.userGroup.findUnique({ where: { workspaceId_handle: { workspaceId, handle: body.handle } } })))
    throw badRequest(`@${body.handle} is already used by another team`);
  const ids = body.memberIds ? await checkGroupMembers(workspaceId, body.memberIds) : null;
  await prisma.userGroup.update({ where: { id: g.id }, data: { name: body.name, handle: body.handle, color: body.color } });
  if (ids) await setGroupMembers(g.id, ids);
  invalidate(workspaceId, [['bootstrap', workspaceId]]);
  res.json({ ok: true });
});

router.delete('/:id/groups/:gid', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  await prisma.userGroup.deleteMany({ where: { id: req.params.gid, workspaceId } });
  invalidate(workspaceId, [['bootstrap', workspaceId]]);
  res.json({ ok: true });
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
    tempPassword = generateTempPassword();
    user = await prisma.user.create({
      data: {
        email: body.email,
        name: body.name || body.email.split('@')[0],
        passwordHash: await bcrypt.hash(tempPassword, 10),
        color: ['#FF5C93', '#0AB4FF', '#00B884', '#FFA12F', '#9B59B6'][Math.floor(Math.random() * 5)],
        placeholderOf: workspaceId,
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

/**
 * Issue a temporary password for a member who has never signed in and whose account was created
 * by this workspace (invite or import). Real accounts can never be taken over this way.
 */
router.post('/:id/members/:userId/temp-password', async (req, res) => {
  const workspaceId = req.params.id;
  await authorize(req.userId, 'workspace', workspaceId, { admin: true });
  await requireMember(req.params.userId, workspaceId);
  const user = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!user || user.placeholderOf !== workspaceId || user.lastLoginAt)
    throw forbidden('Only accounts that were created in this workspace and have never signed in can get a temporary password');
  if (!(await administersAllWorkspacesOf(req.userId, user.id)))
    throw forbidden('This person also belongs to a workspace you do not administer, so they must sign in themselves');
  const password = generateTempPassword();
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(password, 10) } });
  res.json({ email: user.email, password });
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

import type { Prisma } from '@prisma/client';
import { prisma, notFound, forbidden } from './core.js';

export type EntityKind =
  | 'workspace'
  | 'space'
  | 'folder'
  | 'list'
  | 'task'
  | 'doc'
  | 'dashboard'
  | 'widget'
  | 'goal'
  | 'target'
  | 'channel'
  | 'message'
  | 'comment'
  | 'checklist'
  | 'checklistItem'
  | 'attachment'
  | 'timeEntry'
  | 'view'
  | 'tag'
  | 'customField'
  | 'status'
  | 'whiteboard';

/** Resolve the workspace an entity belongs to (throws 404 if missing). */
export async function workspaceOf(kind: EntityKind, id: string): Promise<string> {
  let ws: string | undefined | null;
  switch (kind) {
    case 'workspace':
      ws = (await prisma.workspace.findUnique({ where: { id }, select: { id: true } }))?.id;
      break;
    case 'space':
      ws = (await prisma.space.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'folder':
      ws = (await prisma.folder.findUnique({ where: { id }, select: { space: { select: { workspaceId: true } } } }))
        ?.space.workspaceId;
      break;
    case 'list':
      ws = (await prisma.list.findUnique({ where: { id }, select: { space: { select: { workspaceId: true } } } }))
        ?.space.workspaceId;
      break;
    case 'task':
      ws = (await prisma.task.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'doc':
      ws = (await prisma.doc.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'dashboard':
      ws = (await prisma.dashboard.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'widget':
      ws = (
        await prisma.widget.findUnique({ where: { id }, select: { dashboard: { select: { workspaceId: true } } } })
      )?.dashboard.workspaceId;
      break;
    case 'goal':
      ws = (await prisma.goal.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'target':
      ws = (await prisma.goalTarget.findUnique({ where: { id }, select: { goal: { select: { workspaceId: true } } } }))
        ?.goal.workspaceId;
      break;
    case 'channel':
      ws = (await prisma.chatChannel.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'message':
      ws = (
        await prisma.chatMessage.findUnique({ where: { id }, select: { channel: { select: { workspaceId: true } } } })
      )?.channel.workspaceId;
      break;
    case 'comment': {
      const c = await prisma.comment.findUnique({
        where: { id },
        select: { task: { select: { workspaceId: true } }, doc: { select: { workspaceId: true } } },
      });
      ws = c?.task?.workspaceId ?? c?.doc?.workspaceId;
      break;
    }
    case 'checklist':
      ws = (await prisma.checklist.findUnique({ where: { id }, select: { task: { select: { workspaceId: true } } } }))
        ?.task.workspaceId;
      break;
    case 'checklistItem':
      ws = (
        await prisma.checklistItem.findUnique({
          where: { id },
          select: { checklist: { select: { task: { select: { workspaceId: true } } } } },
        })
      )?.checklist.task.workspaceId;
      break;
    case 'attachment':
      ws = (await prisma.attachment.findUnique({ where: { id }, select: { task: { select: { workspaceId: true } } } }))
        ?.task.workspaceId;
      break;
    case 'timeEntry':
      ws = (await prisma.timeEntry.findUnique({ where: { id }, select: { task: { select: { workspaceId: true } } } }))
        ?.task.workspaceId;
      break;
    case 'view':
      ws = (await prisma.view.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'tag':
      ws = (await prisma.tag.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'customField':
      ws = (await prisma.customField.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'whiteboard':
      ws = (await prisma.whiteboard.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId;
      break;
    case 'status': {
      const s = await prisma.status.findUnique({
        where: { id },
        select: {
          space: { select: { workspaceId: true } },
          list: { select: { space: { select: { workspaceId: true } } } },
        },
      });
      ws = s?.space?.workspaceId ?? s?.list?.space.workspaceId;
      break;
    }
  }
  if (!ws) throw notFound(kind.charAt(0).toUpperCase() + kind.slice(1));
  return ws;
}

export const isAdminRole = (role: string) => role === 'owner' || role === 'admin';

/** `notGuest`: workspace-level features (Docs hub, Goals, Dashboards, Chat, creating structure) are for members. */
export async function requireMember(userId: string, workspaceId: string, opts: { notGuest?: boolean } = {}) {
  const m = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!m) throw forbidden('You are not a member of this workspace');
  if (opts.notGuest && m.role === 'guest') throw forbidden('Guests can only open the Spaces shared with them');
  return m;
}

/* ----------------------------- Space permissions ----------------------------- */
/*
 * Owners/admins see every Space. Members see public Spaces plus private Spaces shared with them.
 * Guests only see Spaces explicitly shared with them (public or private).
 */
export async function visibleSpaceIds(userId: string, workspaceId: string, role?: string): Promise<string[] | null> {
  const r = role ?? (await requireMember(userId, workspaceId)).role;
  if (isAdminRole(r)) return null; // everything
  const [spaces, shared] = await Promise.all([
    prisma.space.findMany({ where: { workspaceId }, select: { id: true, private: true } }),
    prisma.spaceMember.findMany({ where: { userId, space: { workspaceId } }, select: { spaceId: true } }),
  ]);
  const mine = new Set(shared.map((x) => x.spaceId));
  return spaces.filter((x) => mine.has(x.id) || (!x.private && r !== 'guest')).map((x) => x.id);
}

/** Prisma filter for Lists the user may see in a workspace ({} when unrestricted). */
export async function listScope(userId: string, workspaceId: string, role?: string): Promise<Prisma.ListWhereInput> {
  const ids = await visibleSpaceIds(userId, workspaceId, role);
  return ids ? { spaceId: { in: ids } } : {};
}

/** Prisma filter for Docs: Space docs follow the Space; workspace docs are for members only. */
export async function docScope(userId: string, workspaceId: string, role: string): Promise<Prisma.DocWhereInput> {
  const ids = await visibleSpaceIds(userId, workspaceId, role);
  if (!ids) return {};
  return role === 'guest' ? { spaceId: { in: ids } } : { OR: [{ spaceId: null }, { spaceId: { in: ids } }] };
}

/** The Space an entity lives in: id, null (workspace-level), or undefined (not Space-scoped). */
async function spaceOf(kind: EntityKind, id: string): Promise<string | null | undefined> {
  const viaTask = async (taskId: string | null | undefined) =>
    taskId ? ((await prisma.task.findUnique({ where: { id: taskId }, select: { list: { select: { spaceId: true } } } }))?.list.spaceId ?? undefined) : undefined;
  switch (kind) {
    case 'space':
      return id;
    case 'folder':
      return (await prisma.folder.findUnique({ where: { id }, select: { spaceId: true } }))?.spaceId;
    case 'list':
      return (await prisma.list.findUnique({ where: { id }, select: { spaceId: true } }))?.spaceId;
    case 'task':
      return viaTask(id);
    case 'status': {
      const st = await prisma.status.findUnique({ where: { id }, select: { spaceId: true, list: { select: { spaceId: true } } } });
      return st?.spaceId ?? st?.list?.spaceId;
    }
    case 'checklist':
      return viaTask((await prisma.checklist.findUnique({ where: { id }, select: { taskId: true } }))?.taskId);
    case 'checklistItem':
      return viaTask((await prisma.checklistItem.findUnique({ where: { id }, select: { checklist: { select: { taskId: true } } } }))?.checklist.taskId);
    case 'attachment':
      return viaTask((await prisma.attachment.findUnique({ where: { id }, select: { taskId: true } }))?.taskId);
    case 'timeEntry':
      return viaTask((await prisma.timeEntry.findUnique({ where: { id }, select: { taskId: true } }))?.taskId);
    case 'comment': {
      const c = await prisma.comment.findUnique({ where: { id }, select: { taskId: true, doc: { select: { spaceId: true } } } });
      return c?.taskId ? viaTask(c.taskId) : (c?.doc?.spaceId ?? null);
    }
    case 'doc':
      return (await prisma.doc.findUnique({ where: { id }, select: { spaceId: true } }))?.spaceId ?? null;
    case 'whiteboard':
      return (await prisma.whiteboard.findUnique({ where: { id }, select: { spaceId: true } }))?.spaceId ?? null;
    case 'customField':
      return (await prisma.customField.findUnique({ where: { id }, select: { spaceId: true } }))?.spaceId ?? undefined;
    case 'view': {
      const v = await prisma.view.findUnique({ where: { id }, select: { parentType: true, parentId: true } });
      if (!v || v.parentType === 'workspace') return undefined;
      return spaceOf(v.parentType as EntityKind, v.parentId);
    }
    default:
      return undefined;
  }
}

async function assertChannelAccess(userId: string, kind: 'channel' | 'message', id: string) {
  const channelId = kind === 'channel' ? id : (await prisma.chatMessage.findUnique({ where: { id }, select: { channelId: true } }))?.channelId;
  if (!channelId) return;
  const ch = await prisma.chatChannel.findUnique({ where: { id: channelId }, select: { type: true } });
  if (!ch || ch.type === 'channel') return;
  const member = await prisma.chatChannelMember.findUnique({ where: { channelId_userId: { channelId, userId } } });
  if (!member) throw notFound('Channel');
}

const GUEST_BLOCKED = new Set<EntityKind>(['goal', 'target', 'dashboard', 'widget', 'channel', 'message']);

async function assertSpaceAccess(userId: string, role: string, kind: EntityKind, id: string) {
  if (role === 'guest' && GUEST_BLOCKED.has(kind)) throw forbidden('Guests can only open the Spaces shared with them');
  const spaceId = await spaceOf(kind, id);
  if (spaceId === undefined) return;
  if (spaceId === null) {
    if (role === 'guest') throw forbidden('Guests can only open the Spaces shared with them');
    return;
  }
  const space = await prisma.space.findUnique({ where: { id: spaceId }, select: { private: true } });
  if (!space || (!space.private && role !== 'guest')) return;
  const shared = await prisma.spaceMember.findUnique({ where: { spaceId_userId: { spaceId, userId } } });
  // 404 rather than 403 so private Spaces don't reveal that they exist.
  if (!shared) throw notFound(kind.charAt(0).toUpperCase() + kind.slice(1));
}

/**
 * Resolve the entity's workspace and assert the user may access it. Returns workspaceId.
 * `admin`: owner/admin only. `manage`: changes to structure/settings (not allowed for guests).
 */
export async function authorize(userId: string, kind: EntityKind, id: string, opts: { admin?: boolean; manage?: boolean } = {}) {
  const workspaceId = await workspaceOf(kind, id);
  const m = await requireMember(userId, workspaceId);
  if (opts.admin && !isAdminRole(m.role)) throw forbidden('Admin permission required');
  if (opts.manage && m.role === 'guest') throw forbidden('Guests cannot change Spaces, Folders, Lists or settings');
  if (!isAdminRole(m.role)) await assertSpaceAccess(userId, m.role, kind, id);
  if (kind === 'channel' || kind === 'message') await assertChannelAccess(userId, kind, id);
  return workspaceId;
}

/**
 * True when `requesterId` is owner/admin of every workspace `targetUserId` belongs to
 * (ignoring `exceptWorkspaceId`). Guards actions that could hand over an account, such as
 * issuing a temporary password for a never-used placeholder.
 */
export async function administersAllWorkspacesOf(requesterId: string, targetUserId: string, exceptWorkspaceId?: string) {
  const memberships = await prisma.workspaceMember.findMany({ where: { userId: targetUserId }, select: { workspaceId: true } });
  for (const { workspaceId } of memberships) {
    if (workspaceId === exceptWorkspaceId) continue;
    const mine = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: requesterId } } });
    if (!mine || !['owner', 'admin'].includes(mine.role)) return false;
  }
  return true;
}

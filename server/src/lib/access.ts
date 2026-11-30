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
  | 'status';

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

export async function requireMember(userId: string, workspaceId: string) {
  const m = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!m) throw forbidden('You are not a member of this workspace');
  return m;
}

/** Resolve the entity's workspace and assert the user is a member. Returns workspaceId. */
export async function authorize(userId: string, kind: EntityKind, id: string, opts: { admin?: boolean } = {}) {
  const workspaceId = await workspaceOf(kind, id);
  const m = await requireMember(userId, workspaceId);
  if (opts.admin && !['owner', 'admin'].includes(m.role)) throw forbidden('Admin permission required');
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

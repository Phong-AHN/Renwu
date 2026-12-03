/*
 * Files, Doc history & comments, public share links (Docs and tasks).
 * `publicRouter` is mounted without authentication: it only serves items whose owners turned on a
 * public link, and only read-only data.
 */
import { Router } from 'express';
import { randomBytes } from 'crypto';
import multer from 'multer';
import path from 'path';
import { z } from 'zod';
import { prisma, badRequest, notFound, userSelect, parseJSON } from '../lib/core.js';
import { authorize, requireMember } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { UPLOAD_DIR } from '../lib/uploads.js';
import { mentionIds, notifyUsers, htmlToText, effectiveStatuses } from '../lib/tasks.js';
import { resetCollab } from '../lib/collab.js';

const router = Router();
export const publicRouter = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${path.extname(file.originalname).slice(0, 12)}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

/** Generic upload (editor images, chat files). */
router.post('/files', upload.single('file'), async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  if (!req.file) throw badRequest('No file uploaded');
  res.json({
    url: `/uploads/${req.file.filename}`,
    name: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
    size: req.file.size,
    mimeType: req.file.mimetype,
  });
});

/* ----------------------------- Doc history ----------------------------- */

const VERSION_GAP_MS = 10 * 60 * 1000;
const MAX_VERSIONS = 100;

/** Keep the state a Doc had before an edit, at most one snapshot per 10 minutes. */
export async function snapshotDocVersion(docId: string, userId: string, force = false) {
  const doc = await prisma.doc.findUnique({ where: { id: docId }, select: { title: true, content: true } });
  if (!doc) return;
  const last = await prisma.docVersion.findFirst({ where: { docId }, orderBy: { createdAt: 'desc' } });
  if (!force && last && Date.now() - last.createdAt.getTime() < VERSION_GAP_MS) return;
  if (last && last.content === doc.content && last.title === doc.title) return;
  await prisma.docVersion.create({ data: { docId, title: doc.title, content: doc.content, userId } });
  const extra = await prisma.docVersion.findMany({ where: { docId }, orderBy: { createdAt: 'desc' }, skip: MAX_VERSIONS, select: { id: true } });
  if (extra.length) await prisma.docVersion.deleteMany({ where: { id: { in: extra.map((v) => v.id) } } });
}

router.get('/docs/:id/versions', async (req, res) => {
  await authorize(req.userId, 'doc', req.params.id);
  const rows = await prisma.docVersion.findMany({ where: { docId: req.params.id }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, userId: true, createdAt: true, content: true } });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId).filter(Boolean) as string[])] } }, select: userSelect });
  res.json(rows.map(({ content, ...r }) => ({ ...r, words: htmlToText(content, 1_000_000).split(/\s+/).filter(Boolean).length, user: users.find((u) => u.id === r.userId) ?? null })));
});

router.get('/docs/:id/versions/:vid', async (req, res) => {
  await authorize(req.userId, 'doc', req.params.id);
  const v = await prisma.docVersion.findFirst({ where: { id: req.params.vid, docId: req.params.id } });
  if (!v) throw notFound('Version');
  res.json(v);
});

router.post('/docs/:id/versions/:vid/restore', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'doc', req.params.id);
  const v = await prisma.docVersion.findFirst({ where: { id: req.params.vid, docId: req.params.id } });
  if (!v) throw notFound('Version');
  await snapshotDocVersion(req.params.id, req.userId, true); // the current state stays restorable
  const doc = await prisma.doc.update({ where: { id: req.params.id }, data: { title: v.title, content: v.content } });
  await resetCollab('doc', doc.id);
  invalidate(workspaceId, [['doc', doc.id], ['docs', workspaceId], ['doc-versions', doc.id]], req.socketId);
  res.json(doc);
});

/* ----------------------------- Doc comments ----------------------------- */

router.get('/docs/:id/comments', async (req, res) => {
  await authorize(req.userId, 'doc', req.params.id);
  const rows = await prisma.comment.findMany({ where: { docId: req.params.id }, include: { user: { select: userSelect }, assignee: { select: userSelect } }, orderBy: { createdAt: 'asc' } });
  res.json(rows.map((c) => ({ ...c, reactions: parseJSON(c.reactions, {}) })));
});

router.post('/docs/:id/comments', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'doc', req.params.id);
  const body = z.object({ body: z.string().min(1).max(20000), parentId: z.string().nullable().optional() }).parse(req.body);
  if (body.parentId && !(await prisma.comment.findFirst({ where: { id: body.parentId, docId: req.params.id } }))) throw badRequest('Invalid thread');
  const c = await prisma.comment.create({ data: { docId: req.params.id, userId: req.userId, body: body.body, parentId: body.parentId ?? null }, include: { user: { select: userSelect } } });
  const doc = await prisma.doc.findUnique({ where: { id: req.params.id }, select: { title: true, creatorId: true } });
  await notifyUsers({ workspaceId, actorId: req.userId, type: 'doc_comment', text: `commented on “${doc?.title || 'Untitled'}”: "${htmlToText(body.body, 80)}"`, userIds: [...(await mentionIds(body.body)), ...(doc ? [doc.creatorId] : [])] });
  invalidate(workspaceId, [['doc-comments', req.params.id]], req.socketId);
  res.json({ ...c, reactions: {} });
});

/* ----------------------------- Public links ----------------------------- */

const token = () => randomBytes(18).toString('base64url');

router.post('/docs/:id/share', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'doc', req.params.id);
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const doc = await prisma.doc.update({ where: { id: req.params.id }, data: { publicToken: enabled ? token() : null } });
  invalidate(workspaceId, [['doc', doc.id]], req.socketId);
  res.json({ publicToken: doc.publicToken });
});

router.post('/tasks/:id/share', async (req, res) => {
  const workspaceId = await authorize(req.userId, 'task', req.params.id);
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const t = await prisma.task.update({ where: { id: req.params.id }, data: { publicToken: enabled ? token() : null } });
  invalidate(workspaceId, [['task', t.id]], req.socketId);
  res.json({ publicToken: t.publicToken });
});

type PublicPage = { id: string; title: string; content: string; icon: string | null; pages: PublicPage[] };
async function publicPages(parentId: string, depth = 0): Promise<PublicPage[]> {
  if (depth > 5) return [];
  const pages = await prisma.doc.findMany({ where: { parentId, archived: false }, orderBy: { order: 'asc' }, select: { id: true, title: true, content: true, icon: true } });
  return Promise.all(pages.map(async (p) => ({ ...p, pages: await publicPages(p.id, depth + 1) })));
}

publicRouter.get('/docs/:token', async (req, res) => {
  const doc = await prisma.doc.findUnique({ where: { publicToken: req.params.token }, select: { id: true, title: true, content: true, icon: true, updatedAt: true, archived: true, workspace: { select: { name: true } } } });
  if (!doc || doc.archived) throw notFound('Doc');
  res.json({ title: doc.title, content: doc.content, icon: doc.icon, updatedAt: doc.updatedAt, workspace: doc.workspace.name, pages: await publicPages(doc.id) });
});

/* A public view: tasks of one Space/Folder/List with what the view needs to filter and group them.
 * Names, statuses, dates, priority, tags and assignee names are shown; descriptions, comments and
 * e-mail addresses are not. Custom field values are included only for fields the view filters or
 * groups by. */
publicRouter.get('/views/:token', async (req, res) => {
  const v = await prisma.view.findUnique({ where: { publicToken: req.params.token } });
  if (!v || v.ownerId || v.parentType === 'workspace') throw notFound('View');
  const config = parseJSON<Record<string, any>>(v.config, {});
  const listWhere =
    v.parentType === 'list'
      ? { id: v.parentId }
      : v.parentType === 'folder'
        ? { folderId: v.parentId, archived: false }
        : { spaceId: v.parentId, archived: false, OR: [{ folderId: null }, { folder: { archived: false } }] };
  const lists = await prisma.list.findMany({ where: listWhere, select: { id: true, name: true, color: true, spaceId: true, folderId: true, archived: true } });
  if (v.parentType === 'list' && (!lists.length || lists[0].archived)) throw notFound('View');
  const place =
    v.parentType === 'list'
      ? lists[0]?.name
      : v.parentType === 'folder'
        ? (await prisma.folder.findUnique({ where: { id: v.parentId }, select: { name: true } }))?.name
        : (await prisma.space.findUnique({ where: { id: v.parentId }, select: { name: true } }))?.name;
  const usedFields = new Set<string>(
    [...(Array.isArray(config.filters) ? config.filters.map((f: { field?: string }) => f.field) : []), config.groupBy]
      .filter((f): f is string => typeof f === 'string' && f.startsWith('cf:'))
      .map((f) => f.slice(3)),
  );
  const [tasks, fields, workspace, statusSets] = await Promise.all([
    prisma.task.findMany({
      where: { listId: { in: lists.map((l) => l.id) }, archived: false },
      include: { status: true, assignees: { include: { user: { select: { id: true, name: true, color: true, avatarUrl: true } } } }, tags: { include: { tag: true } }, fieldValues: { where: { fieldId: { in: [...usedFields] } } }, list: { select: { id: true, name: true, color: true } }, _count: { select: { subtasks: true } } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.customField.findMany({ where: { id: { in: [...usedFields] } } }),
    prisma.workspace.findUnique({ where: { id: v.workspaceId }, select: { name: true, prefix: true } }),
    Promise.all(lists.map((l) => effectiveStatuses(l.id))),
  ]);
  const statuses = [...new Map(statusSets.flat().map((s) => [s.name.toLowerCase(), s])).values()];
  res.json({
    name: v.name,
    type: v.type,
    place,
    workspace: workspace?.name,
    prefix: workspace?.prefix,
    config: { groupBy: config.groupBy, filters: config.filters, filterMatch: config.filterMatch, sort: config.sort, sort2: config.sort2, showClosed: config.showClosed, subtasks: config.subtasks },
    statuses: statuses.map((s) => ({ id: s.id, name: s.name, color: s.color, type: s.type, order: s.order })),
    lists: lists.map(({ archived: _a, ...l }) => l),
    fields: fields.map((f) => ({ ...f, config: parseJSON(f.config, {}) })),
    tasks: tasks.map((t) => ({
      id: t.id,
      seq: t.seq,
      name: t.name,
      listId: t.listId,
      list: t.list,
      parentId: t.parentId,
      status: { id: t.status.id, name: t.status.name, color: t.status.color, type: t.status.type, order: t.status.order },
      statusId: t.statusId,
      priority: t.priority,
      startDate: t.startDate,
      dueDate: t.dueDate,
      points: t.points,
      order: t.order,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      closedAt: t.closedAt,
      assignees: t.assignees.map((a) => a.user),
      tags: t.tags.map((x) => ({ id: x.tag.id, name: x.tag.name, color: x.tag.color })),
      fields: Object.fromEntries(t.fieldValues.map((f) => [f.fieldId, parseJSON(f.value, null)])),
      subtaskCount: t._count.subtasks,
    })),
  });
});

publicRouter.get('/tasks/:token', async (req, res) => {
  const t = await prisma.task.findUnique({
    where: { publicToken: req.params.token },
    include: {
      status: true,
      assignees: { include: { user: { select: { name: true, color: true, avatarUrl: true } } } },
      tags: { include: { tag: true } },
      subtasks: { where: { archived: false }, include: { status: true }, orderBy: { order: 'asc' } },
      checklists: { include: { items: { orderBy: { order: 'asc' } } }, orderBy: { order: 'asc' } },
      attachments: { select: { name: true, url: true, size: true, mimeType: true } },
      list: { select: { name: true } },
      workspace: { select: { name: true, prefix: true } },
    },
  });
  if (!t || t.archived) throw notFound('Task');
  res.json({
    id: `${t.workspace.prefix}-${t.seq}`,
    name: t.name,
    description: t.description,
    status: { name: t.status.name, color: t.status.color, type: t.status.type },
    priority: t.priority,
    startDate: t.startDate,
    dueDate: t.dueDate,
    list: t.list.name,
    workspace: t.workspace.name,
    assignees: t.assignees.map((a) => a.user),
    tags: t.tags.map((x) => ({ name: x.tag.name, color: x.tag.color })),
    subtasks: t.subtasks.map((s) => ({ name: s.name, status: { name: s.status.name, color: s.status.color, type: s.status.type } })),
    checklists: t.checklists.map((c) => ({ name: c.name, items: c.items.map((i) => ({ name: i.name, resolved: i.resolved })) })),
    attachments: t.attachments,
    updatedAt: t.updatedAt,
  });
});

export default router;

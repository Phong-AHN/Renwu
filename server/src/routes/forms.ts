/* Form views (public task intake) and the per-location activity feed. */
import { Router } from 'express';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import { prisma, badRequest, notFound, parseJSON, userSelect, toDate } from '../lib/core.js';
import { authorize, listScope, requireMember, type EntityKind } from '../lib/access.js';
import { invalidate } from '../lib/realtime.js';
import { addWatchers, effectiveStatuses, emitTaskEvent, logActivity, nextSeq, notifyUsers } from '../lib/tasks.js';

const router = Router();
export const publicForms = Router();

interface FormField {
  key: string; // name | description | dueDate | priority | cf:<id>
  label: string;
  required?: boolean;
  help?: string;
}

const fieldSchema = z.object({ key: z.string().regex(/^(name|description|dueDate|priority|cf:[\w-]+)$/), label: z.string().max(200), required: z.boolean().optional(), help: z.string().max(300).optional() });

async function formForView(userId: string, viewId: string) {
  const view = await prisma.view.findUnique({ where: { id: viewId } });
  if (!view || view.type !== 'form') throw notFound('Form');
  const workspaceId = await authorize(userId, 'view', viewId);
  let form = await prisma.form.findUnique({ where: { viewId } });
  if (!form) {
    // Default target List: the location itself, or its first List.
    const listId =
      view.parentType === 'list'
        ? view.parentId
        : ((await prisma.list.findFirst({
            where: view.parentType === 'folder' ? { folderId: view.parentId } : view.parentType === 'space' ? { spaceId: view.parentId } : { space: { workspaceId } },
            orderBy: { order: 'asc' },
          }))?.id ?? null);
    form = await prisma.form.create({
      data: {
        workspaceId,
        viewId,
        listId,
        title: view.name,
        fields: JSON.stringify([
          { key: 'name', label: 'Title', required: true },
          { key: 'description', label: 'Details' },
        ]),
        creatorId: userId,
      },
    });
  }
  return form;
}
const formOut = (f: { fields: string; [k: string]: unknown }) => ({ ...f, fields: parseJSON<FormField[]>(f.fields, []) });

router.get('/forms/by-view/:viewId', async (req, res) => {
  res.json(formOut(await formForView(req.userId, req.params.viewId)));
});

router.patch('/forms/:id', async (req, res) => {
  const form = await prisma.form.findUnique({ where: { id: req.params.id } });
  if (!form) throw notFound('Form');
  await authorize(req.userId, 'view', form.viewId, { manage: true });
  const body = z
    .object({ title: z.string().max(200).optional(), description: z.string().max(5000).optional(), fields: z.array(fieldSchema).max(30).optional(), active: z.boolean().optional(), listId: z.string().nullable().optional() })
    .parse(req.body);
  if (body.listId) {
    const ws = await authorize(req.userId, 'list', body.listId);
    if (ws !== form.workspaceId) throw badRequest('Choose a List in this workspace');
  }
  if (body.fields && !body.fields.some((f) => f.key === 'name')) throw badRequest('A form needs the task title question');
  const updated = await prisma.form.update({ where: { id: form.id }, data: { ...body, fields: body.fields ? JSON.stringify(body.fields) : undefined } });
  res.json(formOut(updated));
});

router.post('/forms/:id/share', async (req, res) => {
  const form = await prisma.form.findUnique({ where: { id: req.params.id } });
  if (!form) throw notFound('Form');
  await authorize(req.userId, 'view', form.viewId, { manage: true });
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const updated = await prisma.form.update({ where: { id: form.id }, data: { publicToken: enabled ? (form.publicToken ?? randomBytes(18).toString('base64url')) : null } });
  res.json({ publicToken: updated.publicToken });
});

/* ----------------------------- Public form ----------------------------- */

async function publicDefinition(token: string) {
  const form = await prisma.form.findUnique({ where: { publicToken: token } });
  if (!form || !form.active || !form.listId) return null;
  const fields = parseJSON<FormField[]>(form.fields, []);
  const cfIds = fields.filter((f) => f.key.startsWith('cf:')).map((f) => f.key.slice(3));
  const cfs = await prisma.customField.findMany({ where: { id: { in: cfIds }, workspaceId: form.workspaceId } });
  const ws = await prisma.workspace.findUnique({ where: { id: form.workspaceId }, select: { name: true } });
  return {
    form,
    cfs,
    out: {
      title: form.title,
      description: form.description,
      workspace: ws?.name ?? '',
      fields: fields.map((f) => {
        const cf = cfs.find((c) => `cf:${c.id}` === f.key);
        return { ...f, type: cf ? cf.type : f.key, options: cf ? (parseJSON<{ options?: unknown[] }>(cf.config, {}).options ?? []) : undefined };
      }),
    },
  };
}

publicForms.get('/forms/:token', async (req, res) => {
  const def = await publicDefinition(req.params.token);
  if (!def) throw notFound('Form');
  res.json(def.out);
});

// Tiny in-memory rate limit for anonymous submissions (per IP).
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 20;
}

publicForms.post('/forms/:token', async (req, res) => {
  if (limited(req.ip ?? 'unknown')) throw badRequest('Too many submissions — try again in a minute');
  const def = await publicDefinition(req.params.token);
  if (!def) throw notFound('Form');
  const { form, cfs } = def;
  const answers = z.record(z.unknown()).parse(req.body?.answers ?? {});
  const fields = parseJSON<FormField[]>(form.fields, []);
  for (const f of fields) {
    const v = answers[f.key];
    if (f.required && (v === undefined || v === null || String(v).trim() === '')) throw badRequest(`“${f.label}” is required`);
  }
  const name = String(answers.name ?? '').trim().slice(0, 500);
  if (!name) throw badRequest('A title is required');
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const description = answers.description ? `<p>${escape(String(answers.description).slice(0, 10000)).replace(/\n/g, '<br>')}</p>` : '';
  const priority = [1, 2, 3, 4].includes(Number(answers.priority)) ? Number(answers.priority) : null;
  const due = answers.dueDate ? toDate(String(answers.dueDate)) : null;
  const statuses = await effectiveStatuses(form.listId!);
  const creator = (await prisma.user.findUnique({ where: { id: form.creatorId }, select: { id: true } }))?.id;
  if (!creator) throw notFound('Form');
  const task = await prisma.task.create({
    data: {
      seq: await nextSeq(form.workspaceId),
      workspaceId: form.workspaceId,
      listId: form.listId!,
      name,
      description,
      priority,
      dueDate: due,
      statusId: (statuses.find((s) => s.type === 'open') ?? statuses[0]).id,
      creatorId: creator,
      order: Date.now(),
    },
  });
  for (const cf of cfs) {
    const v = answers[`cf:${cf.id}`];
    if (v === undefined || v === null || v === '') continue;
    await prisma.customFieldValue.create({ data: { taskId: task.id, fieldId: cf.id, value: JSON.stringify(v) } });
  }
  await addWatchers(task.id, [creator]);
  await logActivity(task.id, creator, 'created', { form: form.title || 'a form' });
  await prisma.form.update({ where: { id: form.id }, data: { submissions: { increment: 1 } } });
  await notifyUsers({ workspaceId: form.workspaceId, actorId: null, taskId: task.id, type: 'form', text: `New response to “${form.title || 'Form'}”: ${name}`, userIds: [creator] });
  await emitTaskEvent({ type: 'task_created', taskId: task.id, workspaceId: form.workspaceId, actorId: creator });
  invalidate(form.workspaceId, [['tasks'], ['bootstrap', form.workspaceId]]);
  res.json({ ok: true });
});

/* ----------------------------- Activity feed ----------------------------- */

router.get('/activity', async (req, res) => {
  const scopeType = String(req.query.scopeType) as 'workspace' | 'space' | 'folder' | 'list';
  const scopeId = String(req.query.scopeId);
  const before = req.query.before ? new Date(String(req.query.before)) : undefined;
  const workspaceId = await authorize(req.userId, scopeType as EntityKind, scopeId);
  const me = await requireMember(req.userId, workspaceId);
  const scope = await listScope(req.userId, workspaceId, me.role);
  const where =
    scopeType === 'list'
      ? { listId: scopeId }
      : scopeType === 'folder'
        ? { list: { folderId: scopeId, ...scope } }
        : scopeType === 'space'
          ? { list: { spaceId: scopeId, ...scope } }
          : { workspaceId, list: scope };
  const rows = await prisma.activity.findMany({
    where: { task: where, ...(before ? { createdAt: { lt: before } } : {}), type: { notIn: ['imported'] } },
    include: { user: { select: userSelect }, task: { select: { id: true, name: true, seq: true, status: { select: { color: true, type: true } } } } },
    orderBy: { createdAt: 'desc' },
    take: 80,
  });
  res.json(rows.map((a) => ({ ...a, data: parseJSON(a.data, {}) })));
});

export default router;

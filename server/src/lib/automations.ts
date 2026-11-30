/*
 * Automations engine: "When <trigger> [if <conditions>] then <actions>".
 *
 * Task code emits events through `emitTaskEvent` (lib/tasks.ts); this module registers the handler.
 * Actions reuse the normal task functions, so activity, notifications and realtime work as usual.
 * Chains are allowed but capped (`depth`) so two rules can't ping-pong forever.
 */
import { prisma, parseJSON } from './core.js';
import { invalidate } from './realtime.js';
import { addWatchers, applyTaskPatch, effectiveStatuses, emitTaskEvent, logActivity, nextSeq, notifyUsers, onTaskEvent, taskAudience, type TaskEvent } from './tasks.js';

export const TRIGGERS = ['task_created', 'status_changed', 'priority_changed', 'assignee_added', 'tag_added', 'task_moved', 'comment_added', 'field_changed', 'due_date_arrives'] as const;
export const ACTIONS = [
  'change_status',
  'set_priority',
  'set_due_date',
  'move_to_list',
  'archive',
  'add_assignees',
  'remove_assignees',
  'add_tag',
  'remove_tag',
  'add_comment',
  'create_subtask',
  'add_checklist',
  'notify',
  'set_field',
] as const;
export const CONDITIONS = ['priority', 'status', 'assignee', 'no_assignee', 'tag', 'field'] as const;

type Params = Record<string, any>;
export interface Rule {
  type: string;
  [k: string]: any;
}

type LoadedTask = NonNullable<Awaited<ReturnType<typeof loadTask>>>;
const loadTask = (id: string) =>
  prisma.task.findUnique({
    where: { id },
    include: { list: { select: { id: true, folderId: true, spaceId: true } }, status: true, assignees: true, tags: true, fieldValues: true },
  });

const same = (a: unknown, b: unknown) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function triggerMatches(t: Rule, e: TaskEvent) {
  const d = (e.data ?? {}) as Params;
  switch (t.type) {
    case 'status_changed':
      if (t.from && !same(t.from, d.from)) return false;
      if (t.to === '__done__') return d.toType === 'done' || d.toType === 'closed';
      return !t.to || same(t.to, d.to);
    case 'priority_changed':
      return t.to === undefined || t.to === null || t.to === '' || Number(t.to) === Number(d.to ?? 0);
    case 'assignee_added':
      return !t.userId || t.userId === d.userId;
    case 'tag_added':
      return !t.tagId || t.tagId === d.tagId;
    case 'task_moved':
      return !t.listId || t.listId === d.to;
    case 'field_changed':
      return (!t.fieldId || t.fieldId === d.fieldId) && (t.value === undefined || t.value === '' || JSON.stringify(t.value) === JSON.stringify(d.value));
    default:
      return true;
  }
}

function conditionsMatch(conds: Rule[], task: LoadedTask) {
  return conds.every((c) => {
    const neg = c.op === 'is_not';
    let ok = true;
    switch (c.type) {
      case 'priority':
        ok = Number(task.priority ?? 0) === Number(c.value ?? 0);
        break;
      case 'status':
        ok = same(task.status.name, c.value);
        break;
      case 'assignee':
        ok = task.assignees.some((a) => a.userId === c.value);
        break;
      case 'no_assignee':
        ok = task.assignees.length === 0;
        break;
      case 'tag':
        ok = task.tags.some((t) => t.tagId === c.value);
        break;
      case 'field': {
        const v = task.fieldValues.find((f) => f.fieldId === c.fieldId);
        ok = v ? JSON.stringify(parseJSON(v.value, null)) === JSON.stringify(c.value) : c.value === null || c.value === undefined || c.value === '';
        break;
      }
    }
    return neg ? !ok : ok;
  });
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Run one automation's actions on a task. Returns a short summary for the run log. */
async function runActions(a: { id: string; name: string; creatorId: string; actions: string }, task: LoadedTask, depth: number) {
  const actor = (await prisma.user.findUnique({ where: { id: a.creatorId }, select: { id: true } }))?.id ?? task.creatorId;
  const done: string[] = [];
  const touched = new Set<string>([task.id]);
  const ctx = { depth };
  for (const act of parseJSON<Rule[]>(a.actions, [])) {
    switch (act.type) {
      case 'change_status': {
        const statuses = await effectiveStatuses(task.listId);
        const s = statuses.find((x) => same(x.name, act.status)) ?? (act.status === '__done__' ? statuses.find((x) => x.type === 'closed' || x.type === 'done') : undefined);
        if (s) (await applyTaskPatch(task.id, { statusId: s.id }, actor, ctx), done.push(`status → ${s.name}`));
        break;
      }
      case 'set_priority':
        await applyTaskPatch(task.id, { priority: act.priority ? Number(act.priority) : null }, actor, ctx);
        done.push('priority');
        break;
      case 'set_due_date': {
        const d = new Date();
        d.setDate(d.getDate() + Number(act.days ?? 0));
        d.setHours(17, 0, 0, 0);
        await applyTaskPatch(task.id, { dueDate: d.toISOString() }, actor, ctx);
        done.push(`due in ${act.days ?? 0}d`);
        break;
      }
      case 'move_to_list':
        if (act.listId) (await applyTaskPatch(task.id, { listId: String(act.listId) }, actor, ctx), done.push('moved'));
        break;
      case 'archive':
        await applyTaskPatch(task.id, { archived: true }, actor, ctx);
        done.push('archived');
        break;
      case 'add_assignees': {
        const members = new Set((await prisma.workspaceMember.findMany({ where: { workspaceId: task.workspaceId }, select: { userId: true } })).map((m) => m.userId));
        const ids = (act.userIds ?? []).filter((u: string) => members.has(u) && !task.assignees.some((x) => x.userId === u));
        if (!ids.length) break;
        await prisma.taskAssignee.createMany({ data: ids.map((userId: string) => ({ taskId: task.id, userId })), skipDuplicates: true });
        await addWatchers(task.id, ids);
        await notifyUsers({ workspaceId: task.workspaceId, actorId: actor, taskId: task.id, type: 'assigned', text: 'assigned this task to you', userIds: ids });
        for (const u of ids) await emitTaskEvent({ type: 'assignee_added', taskId: task.id, workspaceId: task.workspaceId, actorId: actor, data: { userId: u }, depth });
        done.push(`assigned ${ids.length}`);
        break;
      }
      case 'remove_assignees':
        await prisma.taskAssignee.deleteMany({ where: { taskId: task.id, ...(act.userIds?.length ? { userId: { in: act.userIds } } : {}) } });
        done.push('unassigned');
        break;
      case 'add_tag':
        if (act.tagId && (await prisma.tag.findFirst({ where: { id: act.tagId, workspaceId: task.workspaceId } }))) {
          await prisma.taskTag.createMany({ data: [{ taskId: task.id, tagId: act.tagId }], skipDuplicates: true });
          done.push('tagged');
        }
        break;
      case 'remove_tag':
        await prisma.taskTag.deleteMany({ where: { taskId: task.id, tagId: act.tagId } });
        done.push('untagged');
        break;
      case 'add_comment':
        if (String(act.text ?? '').trim()) {
          await prisma.comment.create({ data: { taskId: task.id, userId: actor, body: `<p>${escapeHtml(String(act.text)).replace(/\n/g, '<br>')}</p>` } });
          done.push('commented');
        }
        break;
      case 'create_subtask': {
        const statuses = await effectiveStatuses(task.listId);
        const sub = await prisma.task.create({
          data: {
            seq: await nextSeq(task.workspaceId),
            workspaceId: task.workspaceId,
            listId: task.listId,
            parentId: task.id,
            name: String(act.name || 'Subtask').slice(0, 500),
            statusId: (statuses.find((s) => s.type === 'open') ?? statuses[0]).id,
            creatorId: actor,
            order: Date.now(),
          },
        });
        await logActivity(sub.id, actor, 'created', { automation: a.name });
        touched.add(sub.id);
        done.push('subtask');
        break;
      }
      case 'add_checklist': {
        const items = String(act.items ?? '')
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
        await prisma.checklist.create({ data: { taskId: task.id, name: String(act.name || 'Checklist'), order: Date.now(), items: { create: items.map((name, i) => ({ name, order: i * 1000 })) } } });
        done.push('checklist');
        break;
      }
      case 'notify': {
        const who: string[] = act.to === 'assignees' ? task.assignees.map((x) => x.userId) : act.to === 'watchers' ? await taskAudience(task.id) : (act.userIds ?? []);
        // System-style notification (no actor) so the rule's creator is notified too.
        await notifyUsers({ workspaceId: task.workspaceId, actorId: null, taskId: task.id, type: 'automation', text: String(act.message || `Automation “${a.name}” ran on this task`), userIds: who });
        done.push(`notified ${who.length}`);
        break;
      }
      case 'set_field': {
        const field = await prisma.customField.findFirst({ where: { id: act.fieldId, workspaceId: task.workspaceId } });
        if (!field) break;
        if (act.value === null || act.value === undefined || act.value === '') await prisma.customFieldValue.deleteMany({ where: { taskId: task.id, fieldId: field.id } });
        else
          await prisma.customFieldValue.upsert({
            where: { taskId_fieldId: { taskId: task.id, fieldId: field.id } },
            create: { taskId: task.id, fieldId: field.id, value: JSON.stringify(act.value) },
            update: { value: JSON.stringify(act.value) },
          });
        done.push(`${field.name} set`);
        break;
      }
    }
  }
  await logActivity(task.id, actor, 'automation', { name: a.name, did: done });
  invalidate(task.workspaceId, [['tasks'], ['home'], ['bootstrap', task.workspaceId], ...[...touched].map((id) => ['task', id])]);
  return done.join(', ') || 'no changes';
}

async function record(a: { id: string }, taskId: string, ok: boolean, message: string, key?: string) {
  await prisma.automationRun.create({ data: { automationId: a.id, taskId, ok, message: message.slice(0, 500), key: key ?? null } });
  await prisma.automation.update({ where: { id: a.id }, data: ok ? { runs: { increment: 1 }, lastRunAt: new Date(), lastError: null } : { lastError: message.slice(0, 500), lastRunAt: new Date() } });
}

const scopeFilter = (task: LoadedTask) => [
  { scopeType: 'workspace' },
  { scopeType: 'space', scopeId: task.list.spaceId },
  ...(task.list.folderId ? [{ scopeType: 'folder', scopeId: task.list.folderId }] : []),
  { scopeType: 'list', scopeId: task.listId },
];

export async function handleTaskEvent(e: TaskEvent) {
  const task = await loadTask(e.taskId);
  if (!task) return;
  const autos = await prisma.automation.findMany({ where: { workspaceId: e.workspaceId, enabled: true, OR: scopeFilter(task) }, orderBy: { createdAt: 'asc' } });
  for (const a of autos) {
    const trigger = parseJSON<Rule>(a.trigger, { type: '' });
    if (trigger.type !== e.type || !triggerMatches(trigger, e)) continue;
    const fresh = await loadTask(task.id); // earlier rules may have changed it
    if (!fresh || !conditionsMatch(parseJSON<Rule[]>(a.conditions, []), fresh)) continue;
    try {
      await record(a, task.id, true, await runActions(a, fresh, (e.depth ?? 0) + 1));
    } catch (err) {
      await record(a, task.id, false, err instanceof Error ? err.message : String(err));
    }
  }
}

/** Time-based trigger, run by the worker: tasks whose due date has just arrived. */
export async function runDueAutomations() {
  const autos = (await prisma.automation.findMany({ where: { enabled: true, trigger: { contains: '"due_date_arrives"' } } })).filter(
    (a) => parseJSON<Rule>(a.trigger, { type: '' }).type === 'due_date_arrives',
  );
  let fired = 0;
  const now = new Date();
  for (const a of autos) {
    const scope =
      a.scopeType === 'list' ? { listId: a.scopeId } : a.scopeType === 'folder' ? { list: { folderId: a.scopeId } } : a.scopeType === 'space' ? { list: { spaceId: a.scopeId } } : {};
    const tasks = await prisma.task.findMany({
      where: { workspaceId: a.workspaceId, archived: false, dueDate: { lte: now, gte: new Date(now.getTime() - 24 * 3600 * 1000) }, status: { type: { notIn: ['done', 'closed'] } }, ...scope },
      select: { id: true, dueDate: true },
      take: 200,
    });
    for (const t of tasks) {
      const key = t.dueDate!.toISOString();
      if (await prisma.automationRun.findFirst({ where: { automationId: a.id, taskId: t.id, key } })) continue;
      const task = await loadTask(t.id);
      if (!task || !conditionsMatch(parseJSON<Rule[]>(a.conditions, []), task)) {
        await prisma.automationRun.create({ data: { automationId: a.id, taskId: t.id, key, ok: true, message: 'conditions not met' } });
        continue;
      }
      try {
        await record(a, t.id, true, await runActions(a, task, 1), key);
        fired++;
      } catch (err) {
        await record(a, t.id, false, err instanceof Error ? err.message : String(err), key);
      }
    }
  }
  return { automations: autos.length, fired };
}

export function registerAutomations() {
  onTaskEvent(handleTaskEvent);
}


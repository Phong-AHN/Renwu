/*
 * Snapshots of a task subtree, List, Folder, Space or Doc as plain JSON.
 *
 * Used by the Trash (delete = snapshot + delete; restore = write the snapshot back with the same
 * ids) and by Templates (write a stripped snapshot back with fresh ids). Restoring re-validates
 * every reference (users, tags, fields, statuses, parents) because the world may have changed.
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma, badRequest } from './core.js';
import { effectiveStatuses } from './tasks.js';

const taskFull = {
  status: true,
  assignees: true,
  watchers: true,
  tags: true,
  fieldValues: true,
  checklists: { include: { items: true } },
  comments: true,
  activities: true,
  attachments: true,
  timeEntries: true,
} satisfies Prisma.TaskInclude;
type FullTask = Prisma.TaskGetPayload<{ include: typeof taskFull }>;

export interface TaskSnap {
  t: FullTask;
  children: TaskSnap[];
}
type Dep = { id: string; taskId: string; dependsOnId: string; type: string };
export interface TasksSnap {
  tasks: TaskSnap[];
  deps: Dep[];
}
export interface ListSnap extends TasksSnap {
  list: Prisma.ListGetPayload<object>;
  statuses: Prisma.StatusGetPayload<object>[];
}
export interface FolderSnap {
  folder: Prisma.FolderGetPayload<object>;
  lists: ListSnap[];
}
export interface SpaceSnap {
  space: Prisma.SpaceGetPayload<object>;
  statuses: Prisma.StatusGetPayload<object>[];
  members: { userId: string }[];
  folders: FolderSnap[];
  lists: ListSnap[];
}
export interface DocSnap {
  doc: Prisma.DocGetPayload<object>;
  comments: Prisma.CommentGetPayload<object>[];
  pages: DocSnap[];
}
export type AnySnap = { kind: 'task'; data: TasksSnap } | { kind: 'list'; data: ListSnap } | { kind: 'folder'; data: FolderSnap } | { kind: 'space'; data: SpaceSnap } | { kind: 'doc'; data: DocSnap };

/* ----------------------------- Taking snapshots ----------------------------- */

function tree(rows: FullTask[], rootIds: string[]): TaskSnap[] {
  const byParent = new Map<string, FullTask[]>();
  for (const r of rows) if (r.parentId) byParent.set(r.parentId, [...(byParent.get(r.parentId) ?? []), r]);
  const make = (t: FullTask, seen: Set<string>): TaskSnap => ({
    t,
    children: seen.has(t.id) ? [] : (byParent.get(t.id) ?? []).map((c) => make(c, new Set(seen).add(t.id))),
  });
  return rows.filter((r) => rootIds.includes(r.id)).map((r) => make(r, new Set()));
}

async function withDescendants(ids: string[]) {
  const all = new Set(ids);
  let frontier = ids;
  for (let depth = 0; frontier.length && depth < 50; depth++) {
    const kids = await prisma.task.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
    frontier = kids.map((k) => k.id).filter((id) => !all.has(id));
    frontier.forEach((id) => all.add(id));
  }
  return [...all];
}

const depsOf = (ids: string[]) =>
  prisma.taskDependency.findMany({ where: { OR: [{ taskId: { in: ids } }, { dependsOnId: { in: ids } }] }, select: { id: true, taskId: true, dependsOnId: true, type: true } });

export async function snapshotTasks(rootIds: string[]): Promise<TasksSnap> {
  const ids = await withDescendants(rootIds);
  const rows = await prisma.task.findMany({ where: { id: { in: ids } }, include: taskFull });
  return { tasks: tree(rows, rootIds), deps: await depsOf(ids) };
}

export async function snapshotList(listId: string): Promise<ListSnap> {
  const list = await prisma.list.findUnique({ where: { id: listId } });
  if (!list) throw badRequest('List not found');
  const [statuses, rows] = await Promise.all([
    prisma.status.findMany({ where: { listId } }),
    prisma.task.findMany({ where: { listId }, include: taskFull }),
  ]);
  const ids = new Set(rows.map((r) => r.id));
  const roots = rows.filter((r) => !r.parentId || !ids.has(r.parentId)).map((r) => r.id);
  return { list, statuses, tasks: tree(rows, roots), deps: await depsOf([...ids]) };
}

export async function snapshotFolder(folderId: string): Promise<FolderSnap> {
  const folder = await prisma.folder.findUnique({ where: { id: folderId } });
  if (!folder) throw badRequest('Folder not found');
  const lists = await prisma.list.findMany({ where: { folderId }, orderBy: { order: 'asc' }, select: { id: true } });
  return { folder, lists: await Promise.all(lists.map((l) => snapshotList(l.id))) };
}

export async function snapshotSpace(spaceId: string): Promise<SpaceSnap> {
  const space = await prisma.space.findUnique({ where: { id: spaceId } });
  if (!space) throw badRequest('Space not found');
  const [statuses, members, folders, loose] = await Promise.all([
    prisma.status.findMany({ where: { spaceId } }),
    prisma.spaceMember.findMany({ where: { spaceId }, select: { userId: true } }),
    prisma.folder.findMany({ where: { spaceId }, orderBy: { order: 'asc' }, select: { id: true } }),
    prisma.list.findMany({ where: { spaceId, folderId: null }, orderBy: { order: 'asc' }, select: { id: true } }),
  ]);
  return {
    space,
    statuses,
    members,
    folders: await Promise.all(folders.map((f) => snapshotFolder(f.id))),
    lists: await Promise.all(loose.map((l) => snapshotList(l.id))),
  };
}

export async function snapshotDoc(docId: string): Promise<DocSnap> {
  const doc = await prisma.doc.findUnique({ where: { id: docId }, omit: { ydoc: true } }).then((d) => (d ? { ...d, ydoc: null } : null));
  if (!doc) throw badRequest('Doc not found');
  const [comments, pages] = await Promise.all([
    prisma.comment.findMany({ where: { docId } }),
    prisma.doc.findMany({ where: { parentId: docId }, orderBy: { order: 'asc' }, select: { id: true } }),
  ]);
  return { doc, comments, pages: await Promise.all(pages.map((p) => snapshotDoc(p.id))) };
}

/** Templates keep structure and content, not history. */
export function stripForTemplate(snap: AnySnap, opts: { dates?: boolean; assignees?: boolean } = {}): AnySnap {
  const task = (s: TaskSnap): TaskSnap => ({
    t: {
      ...s.t,
      comments: [],
      activities: [],
      attachments: [],
      timeEntries: [],
      watchers: [],
      assignees: opts.assignees ? s.t.assignees : [],
      startDate: opts.dates ? s.t.startDate : null,
      dueDate: opts.dates ? s.t.dueDate : null,
      checklists: s.t.checklists.map((c) => ({ ...c, items: c.items.map((i) => ({ ...i, resolved: false })) })),
    },
    children: s.children.filter((c) => !c.t.archived).map(task),
  });
  const list = (l: ListSnap): ListSnap => ({ ...l, tasks: l.tasks.filter((x) => !x.t.archived).map(task), deps: [] });
  const folder = (f: FolderSnap): FolderSnap => ({ ...f, lists: f.lists.filter((x) => !x.list.archived).map(list) });
  const doc = (d: DocSnap): DocSnap => ({ ...d, comments: [], pages: d.pages.map(doc) });
  switch (snap.kind) {
    case 'task':
      return { kind: 'task', data: { tasks: snap.data.tasks.map(task), deps: [] } };
    case 'list':
      return { kind: 'list', data: list(snap.data) };
    case 'folder':
      return { kind: 'folder', data: folder(snap.data) };
    case 'space':
      return { kind: 'space', data: { ...snap.data, members: [], folders: snap.data.folders.filter((f) => !f.folder.archived).map(folder), lists: snap.data.lists.filter((l) => !l.list.archived).map(list) } };
    case 'doc':
      return { kind: 'doc', data: doc(snap.data) };
  }
}

/* ----------------------------- Writing snapshots back ----------------------------- */

export interface WriteOptions {
  workspaceId: string;
  actorId: string;
  /** true = Trash restore (same ids, history kept); false = template (fresh ids, fresh tasks). */
  keepIds: boolean;
}

type StatusLite = { id: string; name: string; type: string };

/**
 * Collects rows in dependency order, validates references, then inserts everything in one
 * transaction. Returns the id of the top-level entity written.
 */
class Writer {
  private idMap = new Map<string, string>();
  spaces: Prisma.SpaceCreateManyInput[] = [];
  spaceMembers: Prisma.SpaceMemberCreateManyInput[] = [];
  statuses: Prisma.StatusCreateManyInput[] = [];
  folders: Prisma.FolderCreateManyInput[] = [];
  lists: Prisma.ListCreateManyInput[] = [];
  tasks: (Prisma.TaskCreateManyInput & { _depth: number })[] = [];
  assignees: Prisma.TaskAssigneeCreateManyInput[] = [];
  watchers: Prisma.TaskWatcherCreateManyInput[] = [];
  taskTags: Prisma.TaskTagCreateManyInput[] = [];
  fieldValues: Prisma.CustomFieldValueCreateManyInput[] = [];
  checklists: Prisma.ChecklistCreateManyInput[] = [];
  items: Prisma.ChecklistItemCreateManyInput[] = [];
  comments: (Prisma.CommentCreateManyInput & { _reply: boolean })[] = [];
  activities: Prisma.ActivityCreateManyInput[] = [];
  attachments: Prisma.AttachmentCreateManyInput[] = [];
  timeEntries: Prisma.TimeEntryCreateManyInput[] = [];
  deps: Dep[] = [];
  docs: (Prisma.DocCreateManyInput & { _depth: number })[] = [];
  private users = new Set<string>();
  private tags = new Set<string>();
  private fields = new Set<string>();
  private types = new Set<string>();
  private now = new Date();

  constructor(private o: WriteOptions) {}

  id(old: string) {
    if (this.o.keepIds) return old;
    let v = this.idMap.get(old);
    if (!v) this.idMap.set(old, (v = randomUUID()));
    return v;
  }
  mapped(old: string) {
    return this.o.keepIds ? old : this.idMap.get(old);
  }

  async load() {
    const [users, tags, fields, types] = await Promise.all([
      prisma.workspaceMember.findMany({ where: { workspaceId: this.o.workspaceId }, select: { userId: true } }),
      prisma.tag.findMany({ where: { workspaceId: this.o.workspaceId }, select: { id: true } }),
      prisma.customField.findMany({ where: { workspaceId: this.o.workspaceId }, select: { id: true } }),
      prisma.taskType.findMany({ where: { workspaceId: this.o.workspaceId }, select: { id: true } }),
    ]);
    // Former members still exist as users (their history stays attributed to them).
    const all = await prisma.user.findMany({ select: { id: true } });
    all.forEach((u) => this.users.add(u.id));
    users.forEach((u) => this.users.add(u.userId));
    tags.forEach((t) => this.tags.add(t.id));
    fields.forEach((f) => this.fields.add(f.id));
    types.forEach((t) => this.types.add(t.id));
  }
  private user(id: string | null | undefined) {
    return id && this.users.has(id) ? id : this.o.actorId;
  }

  addStatuses(rows: { id: string; name: string; color: string; type: string; order: number }[], owner: { spaceId?: string; listId?: string }): StatusLite[] {
    return rows.map((s) => {
      const id = this.id(s.id);
      this.statuses.push({ id, name: s.name, color: s.color, type: s.type, order: s.order, ...owner });
      return { id, name: s.name, type: s.type };
    });
  }

  addTasks(snaps: TaskSnap[], listId: string, statuses: StatusLite[], parentId: string | null, depth = 0) {
    for (const s of snaps) {
      const t = s.t;
      const id = this.id(t.id);
      const status =
        statuses.find((x) => x.id === this.mapped(t.statusId)) ??
        statuses.find((x) => x.name.toLowerCase() === t.status.name.toLowerCase()) ??
        statuses.find((x) => x.type === t.status.type) ??
        statuses[0];
      if (!status) throw badRequest('The destination has no statuses');
      const done = status.type === 'done' || status.type === 'closed';
      const keep = this.o.keepIds;
      this.tasks.push({
        _depth: depth,
        id,
        seq: keep ? t.seq : 0,
        workspaceId: this.o.workspaceId,
        listId,
        parentId,
        name: t.name,
        description: t.description,
        statusId: status.id,
        priority: t.priority,
        startDate: t.startDate,
        dueDate: t.dueDate,
        startDateTime: t.startDateTime,
        dueDateTime: t.dueDateTime,
        remindedDueAt: keep ? t.remindedDueAt : null,
        timeEstimate: t.timeEstimate,
        points: t.points,
        order: t.order,
        archived: keep ? t.archived : false,
        creatorId: keep ? this.user(t.creatorId) : this.o.actorId,
        createdAt: keep ? t.createdAt : this.now,
        updatedAt: keep ? t.updatedAt : this.now,
        closedAt: done ? (keep ? (t.closedAt ?? this.now) : this.now) : null,
        recurrence: t.recurrence,
        typeId: t.typeId && this.types.has(t.typeId) ? t.typeId : null,
        externalId: keep ? t.externalId : null,
      });
      for (const a of t.assignees) if (this.users.has(a.userId)) this.assignees.push({ taskId: id, userId: a.userId });
      for (const w of t.watchers) if (this.users.has(w.userId)) this.watchers.push({ taskId: id, userId: w.userId });
      if (!keep) this.watchers.push({ taskId: id, userId: this.o.actorId });
      for (const g of t.tags) if (this.tags.has(g.tagId)) this.taskTags.push({ taskId: id, tagId: g.tagId });
      for (const v of t.fieldValues) if (this.fields.has(v.fieldId)) this.fieldValues.push({ id: this.id(v.id), taskId: id, fieldId: v.fieldId, value: v.value });
      for (const c of t.checklists) {
        const cid = this.id(c.id);
        this.checklists.push({ id: cid, taskId: id, name: c.name, order: c.order });
        for (const i of c.items)
          this.items.push({ id: this.id(i.id), checklistId: cid, name: i.name, resolved: i.resolved, order: i.order, assigneeId: i.assigneeId && this.users.has(i.assigneeId) ? i.assigneeId : null });
      }
      for (const c of t.comments)
        this.comments.push({ _reply: !!c.parentId, id: this.id(c.id), taskId: id, userId: this.user(c.userId), parentId: c.parentId ? this.id(c.parentId) : null, body: c.body, resolved: c.resolved, reactions: c.reactions, createdAt: c.createdAt, updatedAt: c.updatedAt, externalId: c.externalId });
      for (const a of t.activities) this.activities.push({ id: this.id(a.id), taskId: id, userId: this.user(a.userId), type: a.type, data: a.data, createdAt: a.createdAt });
      for (const a of t.attachments)
        this.attachments.push({ id: this.id(a.id), taskId: id, userId: this.user(a.userId), name: a.name, url: a.url, size: a.size, mimeType: a.mimeType, createdAt: a.createdAt, externalId: a.externalId });
      for (const e of t.timeEntries)
        this.timeEntries.push({ id: this.id(e.id), taskId: id, userId: this.user(e.userId), startedAt: e.startedAt, endedAt: e.endedAt ?? e.startedAt, duration: e.duration, description: e.description, billable: e.billable, createdAt: e.createdAt, externalId: e.externalId });
      if (!keep) this.activities.push({ id: randomUUID(), taskId: id, userId: this.o.actorId, type: 'created', data: JSON.stringify({ fromTemplate: true }), createdAt: this.now });
      this.addTasks(s.children, listId, statuses, id, depth + 1);
    }
  }

  async addList(l: ListSnap, spaceId: string, folderId: string | null, spaceStatuses: StatusLite[], order?: number, name?: string) {
    const id = this.id(l.list.id);
    this.lists.push({
      id,
      spaceId,
      folderId,
      name: name ?? l.list.name,
      color: l.list.color,
      description: l.list.description,
      order: order ?? l.list.order,
      archived: this.o.keepIds ? l.list.archived : false,
      externalId: this.o.keepIds ? l.list.externalId : null,
      createdAt: this.o.keepIds ? l.list.createdAt : this.now,
    });
    const own = this.addStatuses(l.statuses, { listId: id });
    this.addTasks(l.tasks, id, own.length ? own : spaceStatuses, null);
    this.deps.push(...l.deps);
    return id;
  }

  async addFolder(f: FolderSnap, spaceId: string, spaceStatuses: StatusLite[], order?: number, name?: string) {
    const id = this.id(f.folder.id);
    this.folders.push({
      id,
      spaceId,
      name: name ?? f.folder.name,
      color: f.folder.color,
      order: order ?? f.folder.order,
      archived: this.o.keepIds ? f.folder.archived : false,
      externalId: this.o.keepIds ? f.folder.externalId : null,
      createdAt: this.o.keepIds ? f.folder.createdAt : this.now,
    });
    for (const l of f.lists) await this.addList(l, spaceId, id, spaceStatuses);
    return id;
  }

  async addSpace(sp: SpaceSnap, order?: number, name?: string) {
    const id = this.id(sp.space.id);
    const s = sp.space;
    this.spaces.push({
      id,
      workspaceId: this.o.workspaceId,
      name: name ?? s.name,
      color: s.color,
      icon: s.icon,
      description: s.description,
      private: s.private,
      order: order ?? s.order,
      archived: this.o.keepIds ? s.archived : false,
      externalId: this.o.keepIds ? s.externalId : null,
      createdAt: this.o.keepIds ? s.createdAt : this.now,
    });
    const statuses = this.addStatuses(sp.statuses, { spaceId: id });
    for (const m of sp.members) if (this.users.has(m.userId)) this.spaceMembers.push({ spaceId: id, userId: m.userId });
    if (!this.o.keepIds && s.private) this.spaceMembers.push({ spaceId: id, userId: this.o.actorId });
    for (const f of sp.folders) await this.addFolder(f, id, statuses);
    for (const l of sp.lists) await this.addList(l, id, null, statuses);
    return id;
  }

  addDoc(d: DocSnap, parentId: string | null, spaceId: string | null, depth = 0, title?: string) {
    const id = this.id(d.doc.id);
    const keep = this.o.keepIds;
    this.docs.push({
      _depth: depth,
      id,
      workspaceId: this.o.workspaceId,
      spaceId,
      parentId,
      title: title ?? d.doc.title,
      content: d.doc.content,
      icon: d.doc.icon,
      creatorId: keep ? this.user(d.doc.creatorId) : this.o.actorId,
      order: d.doc.order,
      archived: keep ? d.doc.archived : false,
      createdAt: keep ? d.doc.createdAt : this.now,
      updatedAt: keep ? d.doc.updatedAt : this.now,
      externalId: keep ? d.doc.externalId : null,
    });
    for (const c of d.comments)
      this.comments.push({ _reply: !!c.parentId, id: this.id(c.id), docId: id, userId: this.user(c.userId), parentId: c.parentId ? this.id(c.parentId) : null, body: c.body, resolved: c.resolved, reactions: c.reactions, createdAt: c.createdAt, updatedAt: c.updatedAt });
    for (const p of d.pages) this.addDoc(p, id, spaceId, depth + 1);
    return id;
  }

  async flush() {
    // Fresh tasks get new sequence numbers (AHN-123); restored ones keep theirs.
    if (!this.o.keepIds && this.tasks.length) {
      const ws = await prisma.workspace.update({ where: { id: this.o.workspaceId }, data: { taskSeq: { increment: this.tasks.length } } });
      let seq = ws.taskSeq - this.tasks.length;
      for (const t of this.tasks) t.seq = ++seq;
    }
    const taskIds = new Set(this.tasks.map((t) => t.id));
    const externalTaskIds = [...new Set(this.deps.flatMap((d) => [d.taskId, d.dependsOnId]).filter((x) => !taskIds.has(this.mapped(x) ?? '')))];
    const existing = new Set((await prisma.task.findMany({ where: { id: { in: externalTaskIds } }, select: { id: true } })).map((t) => t.id));
    const resolve = (x: string) => (taskIds.has(this.mapped(x) ?? '') ? this.mapped(x)! : existing.has(x) ? x : null);
    const deps = new Map<string, Prisma.TaskDependencyCreateManyInput>();
    for (const d of this.deps) {
      const a = resolve(d.taskId);
      const b = resolve(d.dependsOnId);
      if (a && b && a !== b) deps.set(`${a}|${b}`, { id: this.o.keepIds ? d.id : randomUUID(), taskId: a, dependsOnId: b, type: d.type });
    }
    const strip = <T extends { _depth?: number; _reply?: boolean }>(rows: T[]) => rows.map(({ _depth, _reply, ...r }) => r);
    const byDepth = <T extends { _depth: number }>(rows: T[]) => [...rows].sort((a, b) => a._depth - b._depth);
    await prisma.$transaction(
      async (tx) => {
        if (this.spaces.length) await tx.space.createMany({ data: this.spaces });
        if (this.statuses.length) await tx.status.createMany({ data: this.statuses });
        if (this.spaceMembers.length) await tx.spaceMember.createMany({ data: this.spaceMembers, skipDuplicates: true });
        if (this.folders.length) await tx.folder.createMany({ data: this.folders });
        if (this.lists.length) await tx.list.createMany({ data: this.lists });
        const tasks = byDepth(this.tasks);
        for (let i = 0; i < tasks.length; i += 500) await tx.task.createMany({ data: strip(tasks.slice(i, i + 500)) as Prisma.TaskCreateManyInput[] });
        if (this.assignees.length) await tx.taskAssignee.createMany({ data: this.assignees, skipDuplicates: true });
        if (this.watchers.length) await tx.taskWatcher.createMany({ data: this.watchers, skipDuplicates: true });
        if (this.taskTags.length) await tx.taskTag.createMany({ data: this.taskTags, skipDuplicates: true });
        if (this.fieldValues.length) await tx.customFieldValue.createMany({ data: this.fieldValues, skipDuplicates: true });
        if (this.checklists.length) await tx.checklist.createMany({ data: this.checklists });
        if (this.items.length) await tx.checklistItem.createMany({ data: this.items });
        const docs = byDepth(this.docs);
        if (docs.length) await tx.doc.createMany({ data: strip(docs) as Prisma.DocCreateManyInput[] });
        const roots = this.comments.filter((c) => !c._reply);
        const replies = this.comments.filter((c) => c._reply);
        if (roots.length) await tx.comment.createMany({ data: strip(roots) as Prisma.CommentCreateManyInput[] });
        if (replies.length) await tx.comment.createMany({ data: strip(replies) as Prisma.CommentCreateManyInput[] });
        if (this.activities.length) await tx.activity.createMany({ data: this.activities });
        if (this.attachments.length) await tx.attachment.createMany({ data: this.attachments });
        if (this.timeEntries.length) await tx.timeEntry.createMany({ data: this.timeEntries });
        if (deps.size) await tx.taskDependency.createMany({ data: [...deps.values()], skipDuplicates: true });
      },
      { timeout: 120_000 },
    );
  }
}

/** Where a snapshot is written to. Missing parents fall back to the closest valid place. */
export interface WriteTarget {
  listId?: string; // task snapshots
  parentId?: string | null; // task snapshots (template applied as a subtask)
  spaceId?: string; // list/folder snapshots, docs
  folderId?: string | null; // list snapshots
  docParentId?: string | null; // doc snapshots
  name?: string; // rename the top-level entity
}

export async function writeSnapshot(snap: AnySnap, target: WriteTarget, o: WriteOptions): Promise<{ id: string; ids: string[] }> {
  const w = new Writer(o);
  await w.load();
  let id = '';
  const spaceStatusesOf = async (spaceId: string): Promise<StatusLite[]> =>
    prisma.status.findMany({ where: { spaceId }, orderBy: { order: 'asc' }, select: { id: true, name: true, type: true } });

  switch (snap.kind) {
    case 'task': {
      const listId = target.listId;
      if (!listId || !(await prisma.list.findUnique({ where: { id: listId } }))) throw badRequest('The List this task belonged to no longer exists — restore the List first.');
      let parentId = target.parentId ?? null;
      if (parentId && !(await prisma.task.findUnique({ where: { id: parentId } }))) parentId = null;
      const statuses = (await effectiveStatuses(listId)).map(({ id: sid, name, type }) => ({ id: sid, name, type }));
      const roots = target.name && snap.data.tasks[0] ? [{ ...snap.data.tasks[0], t: { ...snap.data.tasks[0].t, name: target.name } }, ...snap.data.tasks.slice(1)] : snap.data.tasks;
      w.addTasks(roots, listId, statuses, parentId);
      w.deps.push(...snap.data.deps);
      id = w.tasks[0]?.id ?? '';
      break;
    }
    case 'list': {
      const spaceId = target.spaceId!;
      const space = await prisma.space.findUnique({ where: { id: spaceId } });
      if (!space) throw badRequest('The Space this List belonged to no longer exists — restore the Space first.');
      let folderId = target.folderId ?? null;
      if (folderId && !(await prisma.folder.findFirst({ where: { id: folderId, spaceId } }))) folderId = null;
      id = await w.addList(snap.data, spaceId, folderId, await spaceStatusesOf(spaceId), o.keepIds ? undefined : Date.now(), target.name);
      break;
    }
    case 'folder': {
      const spaceId = target.spaceId!;
      if (!(await prisma.space.findUnique({ where: { id: spaceId } }))) throw badRequest('The Space this Folder belonged to no longer exists — restore the Space first.');
      id = await w.addFolder(snap.data, spaceId, await spaceStatusesOf(spaceId), o.keepIds ? undefined : Date.now(), target.name);
      break;
    }
    case 'space':
      id = await w.addSpace(snap.data, o.keepIds ? undefined : Date.now(), target.name);
      break;
    case 'doc': {
      let parent = target.docParentId ?? null;
      if (parent && !(await prisma.doc.findUnique({ where: { id: parent } }))) parent = null;
      let spaceId = target.spaceId ?? null;
      if (spaceId && !(await prisma.space.findUnique({ where: { id: spaceId } }))) spaceId = null;
      id = w.addDoc(snap.data, parent, spaceId, 0, target.name);
      break;
    }
  }
  await w.flush();
  return { id, ids: w.tasks.map((t) => t.id as string) };
}

/** Upload paths referenced by a snapshot (deleted from disk when the Trash item expires). */
export function filesIn(snap: AnySnap): string[] {
  const out: string[] = [];
  const task = (s: TaskSnap) => {
    for (const a of s.t.attachments) if (a.url.startsWith('/uploads/')) out.push(a.url);
    s.children.forEach(task);
  };
  const list = (l: ListSnap) => l.tasks.forEach(task);
  if (snap.kind === 'task') snap.data.tasks.forEach(task);
  if (snap.kind === 'list') list(snap.data);
  if (snap.kind === 'folder') snap.data.lists.forEach(list);
  if (snap.kind === 'space') (snap.data.folders.forEach((f) => f.lists.forEach(list)), snap.data.lists.forEach(list));
  return out;
}

export function countTasks(snap: AnySnap): number {
  const task = (s: TaskSnap): number => 1 + s.children.reduce((n, c) => n + task(c), 0);
  const list = (l: ListSnap) => l.tasks.reduce((n, t) => n + task(t), 0);
  if (snap.kind === 'task') return snap.data.tasks.reduce((n, t) => n + task(t), 0);
  if (snap.kind === 'list') return list(snap.data);
  if (snap.kind === 'folder') return snap.data.lists.reduce((n, l) => n + list(l), 0);
  if (snap.kind === 'space') return [...snap.data.folders.flatMap((f) => f.lists), ...snap.data.lists].reduce((n, l) => n + list(l), 0);
  return 0;
}

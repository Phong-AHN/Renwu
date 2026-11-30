/*
 * ClickUp → Renwu importer. Copies one ClickUp Workspace into a brand-new Renwu workspace:
 * members, Spaces/Folders/Lists, statuses, custom fields, tags, tasks & subtasks, checklists,
 * dependencies, comments & replies, attachments, time entries, Docs, Goals and public chat channels.
 *
 * Runs inside the web process (attachments are written to the web service's volume). Progress
 * is persisted on the ImportJob row and pushed to the importer's browser in realtime.
 */
import { randomBytes, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { prisma, parseJSON } from '../../lib/core.js';
import { emitToUser, joinUserToWorkspace } from '../../lib/realtime.js';
import { decryptSecret } from '../../lib/secrets.js';
import { administersAllWorkspacesOf } from '../../lib/access.js';
import { UPLOAD_DIR, storedName } from '../../lib/uploads.js';
import { ClickUpClient, ClickUpError, ImportCancelled } from './client.js';
import {
  STATUS_TYPE,
  commentToHtml,
  emojiOf,
  fieldOptions,
  fieldTypeOf,
  fieldValue,
  mdToHtml,
  msToDate,
  normColor,
  num,
  priorityOf,
  stripMarkdown,
  textToHtml,
  type FieldOption,
} from './convert.js';

export interface ImportOptions {
  archived: boolean;
  comments: boolean;
  attachments: boolean;
  timeEntries: boolean;
  docs: boolean;
  goals: boolean;
  chat: boolean;
}

export const DEFAULT_OPTIONS: ImportOptions = {
  archived: true,
  comments: true,
  attachments: true,
  timeEntries: true,
  docs: true,
  goals: true,
  chat: true,
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const running = new Set<string>();

export const isImportRunning = (jobId: string) => running.has(jobId);

/** Fire-and-forget: the job reports progress through its database row. */
export function startImport(jobId: string) {
  if (running.has(jobId)) return;
  running.add(jobId);
  void runImport(jobId)
    .catch((e) => console.error('[import] crashed', jobId, e))
    .finally(() => running.delete(jobId));
}

/* ----------------------------- Progress reporting ----------------------------- */

type LogLine = { t: string; level: 'info' | 'warn' | 'error'; msg: string };

class Reporter {
  log: LogLine[] = [];
  stats: Record<string, number> = {};
  phase = '';
  progress = 0;
  private range: [number, number] = [0, 0];
  private lastFlush = 0;

  constructor(
    private jobId: string,
    private userId: string,
  ) {}

  private push(level: LogLine['level'], msg: string) {
    this.log.push({ t: new Date().toISOString(), level, msg });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    void this.flush();
  }
  info = (msg: string) => this.push('info', msg);
  warn = (msg: string) => {
    this.inc('warnings');
    this.push('warn', msg);
  };
  error = (msg: string) => this.push('error', msg);

  inc(key: string, n = 1) {
    this.stats[key] = (this.stats[key] ?? 0) + n;
  }

  async startPhase(name: string, from: number, to: number) {
    this.phase = name;
    this.range = [from, to];
    this.progress = from;
    this.info(name);
    await this.flush(true);
  }

  async step(fraction: number) {
    const [a, b] = this.range;
    this.progress = Math.min(b, a + (b - a) * Math.max(0, Math.min(1, fraction)));
    await this.flush();
  }

  async flush(force = false) {
    if (!force && Date.now() - this.lastFlush < 1000) return;
    this.lastFlush = Date.now();
    await prisma.importJob
      .update({
        where: { id: this.jobId },
        data: { phase: this.phase, progress: this.progress, stats: JSON.stringify(this.stats), log: JSON.stringify(this.log) },
      })
      .catch(() => undefined);
    emitToUser(this.userId, 'invalidate', { keys: [['imports'], ['import', this.jobId]] });
  }
}

async function pool<T>(items: T[], size: number, fn: (item: T, index: number) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ----------------------------- Main ----------------------------- */

async function runImport(jobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job || job.status !== 'pending' || !job.tokenEnc) return;
  const options: ImportOptions = { ...DEFAULT_OPTIONS, ...parseJSON<Partial<ImportOptions>>(job.options, {}) };
  const rep = new Reporter(job.id, job.userId);
  await prisma.importJob.update({ where: { id: jobId }, data: { status: 'running', startedAt: new Date() } });

  try {
    const token = decryptSecret(job.tokenEnc);
    const cu = new ClickUpClient({
      token,
      isCancelled: async () => (await prisma.importJob.findUnique({ where: { id: jobId }, select: { status: true } }))?.status === 'cancelled',
      onRateLimit: (ms) => rep.info(`ClickUp rate limit reached — pausing ${Math.ceil(ms / 1000)}s`),
    });
    const workspaceId = await importTeam(cu, job.userId, job.externalId, options, rep, jobId);
    rep.progress = 100;
    rep.phase = 'Done';
    const secs = Math.round((Date.now() - job.createdAt.getTime()) / 1000);
    rep.info(`Import finished in ${secs < 90 ? `${secs}s` : `${Math.round(secs / 60)} min`} · ${cu.requests} ClickUp requests`);
    await rep.flush(true);
    await prisma.importJob.update({
      where: { id: jobId },
      data: { status: 'completed', workspaceId, tokenEnc: null, finishedAt: new Date() },
    });
  } catch (e) {
    const cancelled = e instanceof ImportCancelled;
    if (!cancelled) {
      console.error('[import] failed', jobId, e);
      rep.error(describe(e));
    } else rep.warn('Import cancelled — data imported so far was kept in the new workspace.');
    await rep.flush(true);
    await prisma.importJob.update({
      where: { id: jobId },
      data: { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? null : describe(e), tokenEnc: null, finishedAt: new Date() },
    });
  } finally {
    // Belt and braces: never leave the token behind.
    await prisma.importJob.update({ where: { id: jobId }, data: { tokenEnc: null } }).catch(() => undefined);
    emitToUser(job.userId, 'invalidate', { keys: [['imports'], ['import', jobId], ['workspaces']] });
  }
}

interface StatusRow {
  id: string;
  name: string;
  type: string;
}
interface ListInfo {
  cuId: string;
  id: string;
  spaceId: string;
  name: string;
  statuses: StatusRow[];
}

async function importTeam(cu: ClickUpClient, importerId: string, teamId: string, options: ImportOptions, rep: Reporter, jobId: string) {
  /* ---------- 1. Connect ---------- */
  await rep.startPhase('Connecting to ClickUp', 0, 2);
  const me = (await cu.get('/api/v2/user'))?.user;
  const team = ((await cu.get('/api/v2/team'))?.teams ?? []).find((t: any) => String(t.id) === String(teamId));
  if (!team) throw new Error('This ClickUp Workspace is no longer accessible with the provided token.');

  /* ---------- 2. Workspace & members ---------- */
  await rep.startPhase('Creating workspace and members', 2, 5);
  const existingNames = new Set(
    (await prisma.workspaceMember.findMany({ where: { userId: importerId }, include: { workspace: true } })).map((m) => m.workspace.name),
  );
  const wsName = existingNames.has(team.name) ? `${team.name} (ClickUp import)` : team.name;
  const ws = await prisma.workspace.create({
    data: {
      name: wsName,
      color: normColor(team.color),
      prefix: String(team.name).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'RW',
      importedFrom: `clickup:${team.id}`,
      members: { create: { userId: importerId, role: 'owner' } },
    },
  });
  await prisma.importJob.update({ where: { id: jobId }, data: { workspaceId: ws.id } });
  joinUserToWorkspace(importerId, ws.id);

  const userMap = new Map<string, { id: string; name: string }>(); // ClickUp user id → Renwu user
  const importer = await prisma.user.findUniqueOrThrow({ where: { id: importerId } });
  if (me?.id) userMap.set(String(me.id), { id: importer.id, name: importer.name });
  const rosterIds = new Set<string>();
  const ROLE: Record<number, string> = { 1: 'admin', 2: 'admin', 3: 'member', 4: 'guest' };

  const ensureUser = async (cuUser: any, role = 'guest'): Promise<{ id: string; name: string } | null> => {
    if (!cuUser?.id) return null;
    const key = String(cuUser.id);
    const known = userMap.get(key);
    if (known) return known;
    const email = String(cuUser.email || `clickup-${key}@import.renwu.local`).trim().toLowerCase();
    let user = await prisma.user.findUnique({ where: { email } });
    // A never-used account from an earlier import/invite by this same admin moves to the new
    // workspace, so temporary passwords can be issued from here.
    if (user?.placeholderOf && !user.lastLoginAt && user.placeholderOf !== ws.id && (await administersAllWorkspacesOf(importerId, user.id, ws.id))) {
      user = await prisma.user.update({ where: { id: user.id }, data: { placeholderOf: ws.id } });
    }
    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          name: String(cuUser.username || cuUser.email || 'Former member').slice(0, 80),
          color: normColor(cuUser.color, userMap.size),
          // Unusable random password: an admin issues a temporary one from People settings.
          passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 10),
          placeholderOf: ws.id,
        },
      });
      rep.inc('membersCreated');
    }
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } },
      create: { workspaceId: ws.id, userId: user.id, role },
      update: {},
    });
    const mapped = { id: user.id, name: user.name };
    userMap.set(key, mapped);
    rep.inc('members');
    return mapped;
  };
  const userOr = async (cuUser: any) => (await ensureUser(cuUser))?.id ?? importer.id;

  for (const m of team.members ?? []) {
    const u = m?.user ?? m;
    if (!u?.id) continue;
    rosterIds.add(String(u.id));
    await ensureUser(u, ROLE[Number(u.role ?? m.role)] ?? 'member');
  }
  rep.info(`${rosterIds.size} members mapped (${rep.stats.membersCreated ?? 0} new accounts)`);

  /* ---------- 3. Spaces, folders, lists, statuses ---------- */
  await rep.startPhase('Copying Spaces, Folders and Lists', 5, 12);
  const archivedFlags = options.archived ? [false, true] : [false];
  const fetchAll = async (pathName: string, key: string) => {
    const out: any[] = [];
    for (const archived of archivedFlags) {
      const res = await cu.get(pathName, { archived });
      for (const item of res?.[key] ?? []) if (!out.some((x) => x.id === item.id)) out.push({ ...item, archived: item.archived ?? archived });
    }
    return out;
  };

  const createStatuses = async (raw: any[] | undefined, owner: { spaceId?: string; listId?: string }): Promise<StatusRow[]> => {
    const src = (raw ?? []).length
      ? [...(raw as any[])].sort((a, b) => (num(a.orderindex) ?? 0) - (num(b.orderindex) ?? 0))
      : [
          { status: 'to do', type: 'open', color: '#87909E' },
          { status: 'in progress', type: 'custom', color: '#5F55EE' },
          { status: 'complete', type: 'closed', color: '#008844' },
        ];
    const rows = src.map((s, i) => ({
      id: randomUUID(),
      name: String(s.status ?? `Status ${i + 1}`).toUpperCase().slice(0, 40),
      color: normColor(s.color, i),
      type: STATUS_TYPE[String(s.type)] ?? 'active',
      order: i,
      ...owner,
    }));
    // Status names must be unique within a set.
    const seen = new Set<string>();
    const unique = rows.filter((r) => (seen.has(r.name) ? false : (seen.add(r.name), true)));
    await prisma.status.createMany({ data: unique });
    rep.inc('statuses', unique.length);
    return unique.map(({ id, name, type }) => ({ id, name, type }));
  };

  const spaces = await fetchAll(`/api/v2/team/${teamId}/space`, 'spaces');
  const spaceMap = new Map<string, string>(); // cu space id → renwu id
  const lists: ListInfo[] = [];

  const createList = async (raw: any, spaceId: string, folderId: string | null, inherited: StatusRow[], folderStatuses: any[] | null, order: number) => {
    const id = randomUUID();
    await prisma.list.create({
      data: {
        id,
        spaceId,
        folderId,
        name: String(raw.name ?? 'List').slice(0, 120),
        description: raw.content ? stripMarkdown(raw.content, 1000) : null,
        color: raw.status?.color ? normColor(raw.status.color) : null,
        order,
        archived: !!raw.archived,
      },
    });
    rep.inc('lists');
    let statuses = inherited;
    if (raw.override_statuses) {
      try {
        const full = await cu.get(`/api/v2/list/${raw.id}`);
        statuses = await createStatuses(full?.statuses, { listId: id });
      } catch (e) {
        rep.warn(`List "${raw.name}": could not read its statuses (${describe(e)}) — using the Space statuses`);
      }
    } else if (folderStatuses) {
      statuses = await createStatuses(folderStatuses, { listId: id });
    }
    lists.push({ cuId: String(raw.id), id, spaceId, name: raw.name, statuses });
  };

  for (const [si, sp] of spaces.entries()) {
    const spaceId = randomUUID();
    spaceMap.set(String(sp.id), spaceId);
    await prisma.space.create({
      data: {
        id: spaceId,
        workspaceId: ws.id,
        name: String(sp.name ?? 'Space').slice(0, 120),
        color: normColor(sp.color, si),
        private: !!sp.private,
        order: (si + 1) * 1000,
        archived: !!sp.archived,
      },
    });
    rep.inc('spaces');
    const spaceStatuses = await createStatuses(sp.statuses, { spaceId });

    const folders = await fetchAll(`/api/v2/space/${sp.id}/folder`, 'folders');
    const folderNames = new Map(folders.map((f) => [String(f.id), f.name]));
    for (const [fi, f] of folders.entries()) {
      const folderId = randomUUID();
      const parentName = f.parent_folder ? folderNames.get(String(f.parent_folder?.id ?? f.parent_folder)) : null;
      await prisma.folder.create({
        data: {
          id: folderId,
          spaceId,
          name: String(parentName ? `${parentName} / ${f.name}` : f.name).slice(0, 120),
          order: (fi + 1) * 1000,
          archived: !!f.archived,
        },
      });
      rep.inc('folders');
      const folderLists: any[] = [...(f.lists ?? [])];
      if (options.archived) {
        try {
          for (const l of (await cu.get(`/api/v2/folder/${f.id}/list`, { archived: true }))?.lists ?? [])
            if (!folderLists.some((x) => x.id === l.id)) folderLists.push({ ...l, archived: true });
        } catch (e) {
          rep.warn(`Folder "${f.name}": archived lists unavailable (${describe(e)})`);
        }
      }
      const folderStatuses = f.override_statuses && f.statuses?.length ? f.statuses : null;
      for (const [li, l] of folderLists.entries()) await createList(l, spaceId, folderId, spaceStatuses, folderStatuses, (li + 1) * 1000);
    }

    const loose = await fetchAll(`/api/v2/space/${sp.id}/list`, 'lists');
    for (const [li, l] of loose.entries()) await createList(l, spaceId, null, spaceStatuses, null, (folders.length + li + 1) * 1000);
    await rep.step((si + 1) / Math.max(1, spaces.length));
  }
  rep.info(`${spaces.length} Spaces, ${rep.stats.folders ?? 0} Folders, ${lists.length} Lists`);
  const listByCu = new Map(lists.map((l) => [l.cuId, l]));

  /* ---------- 4. Custom fields ---------- */
  await rep.startPhase('Copying custom fields', 12, 17);
  const defs = new Map<string, { def: any; spaces: Set<string> }>();
  for (const [i, l] of lists.entries()) {
    try {
      const res = await cu.get(`/api/v2/list/${l.cuId}/field`);
      for (const def of res?.fields ?? []) {
        const entry = defs.get(def.id) ?? { def, spaces: new Set<string>() };
        entry.spaces.add(l.spaceId);
        defs.set(def.id, entry);
      }
    } catch (e) {
      rep.warn(`List "${l.name}": custom fields unavailable (${describe(e)})`);
    }
    await rep.step((i + 1) / Math.max(1, lists.length));
  }
  const fieldMap = new Map<string, { id: string; cuType: string; options: FieldOption[] }>();
  let fieldOrder = 0;
  for (const [cuId, { def, spaces: inSpaces }] of defs) {
    const type = fieldTypeOf(String(def.type));
    if (!type) {
      rep.inc('fieldsSkipped');
      continue;
    }
    const opts = fieldOptions(def);
    const config: Record<string, unknown> = {};
    if (type === 'dropdown' || type === 'labels') config.options = opts.map(({ id, name, color }) => ({ id, name, color }));
    if (type === 'currency') config.currency = String(def.type_config?.currency_type || 'USD').toUpperCase();
    if (type === 'rating') config.max = Math.max(1, Math.min(10, num(def.type_config?.count) ?? 5));
    const id = randomUUID();
    await prisma.customField.create({
      data: {
        id,
        workspaceId: ws.id,
        spaceId: inSpaces.size === 1 ? [...inSpaces][0] : null,
        name: String(def.name ?? 'Field').slice(0, 80),
        type,
        config: JSON.stringify(config),
        order: (fieldOrder += 1000),
      },
    });
    fieldMap.set(cuId, { id, cuType: String(def.type), options: opts });
    rep.inc('customFields');
  }
  if (rep.stats.fieldsSkipped) rep.warn(`${rep.stats.fieldsSkipped} custom field(s) of unsupported types were skipped (formula, relationship, files…)`);

  /* ---------- 5. Fetch tasks ---------- */
  await rep.startPhase('Reading tasks', 17, 40);
  const tasks = new Map<string, any>();
  const homeList = new Map<string, ListInfo>();
  for (const [i, l] of lists.entries()) {
    for (const archived of archivedFlags) {
      for (let page = 0; page < 1000; page++) {
        const res = await cu.get(`/api/v2/list/${l.cuId}/task`, {
          page,
          archived,
          subtasks: true,
          include_closed: true,
          include_markdown_description: true,
        });
        const batch: any[] = res?.tasks ?? [];
        for (const t of batch) {
          if (tasks.has(t.id)) continue;
          tasks.set(t.id, t);
          homeList.set(t.id, listByCu.get(String(t.list?.id)) ?? l);
        }
        if (!batch.length || res?.last_page === true || (res?.last_page === undefined && batch.length < 100)) break;
      }
    }
    rep.stats.tasksRead = tasks.size;
    await rep.step((i + 1) / Math.max(1, lists.length));
  }
  rep.info(`${tasks.size} tasks read`);

  /* ---------- 6. Save tasks ---------- */
  await rep.startPhase('Saving tasks', 40, 48);
  const all = [...tasks.values()];
  // Users referenced on tasks who are no longer in the Workspace become guests.
  for (const t of all) {
    for (const u of [t.creator, ...(t.assignees ?? []), ...(t.watchers ?? [])]) if (u?.id) await ensureUser(u, rosterIds.has(String(u.id)) ? 'member' : 'guest');
  }

  const tagDefs = new Map<string, { id: string; color: string }>();
  for (const t of all) {
    for (const tag of t.tags ?? []) {
      const name = String(typeof tag === 'string' ? tag : tag?.name ?? '').trim().toLowerCase().slice(0, 60);
      if (name && !tagDefs.has(name)) tagDefs.set(name, { id: randomUUID(), color: normColor(tag?.tag_bg, tagDefs.size) });
    }
  }
  const tagRows = [...tagDefs.entries()].map(([name, v]) => ({ id: v.id, color: v.color, name, workspaceId: ws.id }));
  if (tagRows.length) await prisma.tag.createMany({ data: tagRows });
  const tagIdByName = new Map(tagRows.map((r) => [r.name, r.id]));
  rep.inc('tags', tagRows.length);

  const idMap = new Map<string, string>(all.map((t) => [t.id, randomUUID()]));
  const depth = (t: any) => {
    let d = 0;
    let p = t.parent;
    const seen = new Set<string>();
    while (p && tasks.has(p) && !seen.has(p) && d < 50) {
      seen.add(p);
      d++;
      p = tasks.get(p).parent;
    }
    return d;
  };
  const levels = new Map<number, any[]>();
  for (const t of all) levels.set(depth(t), [...(levels.get(depth(t)) ?? []), t]);

  let seq = 0;
  let saved = 0;
  const now = new Date();
  for (const level of [...levels.keys()].sort((a, b) => a - b)) {
    for (const batch of chunks(levels.get(level)!, 250)) {
      const rows = [];
      const assignees: { taskId: string; userId: string }[] = [];
      const watchers: { taskId: string; userId: string }[] = [];
      const taskTags: { taskId: string; tagId: string }[] = [];
      const values: { id: string; taskId: string; fieldId: string; value: string }[] = [];
      const checklists: { id: string; taskId: string; name: string; order: number }[] = [];
      const items: { id: string; checklistId: string; name: string; resolved: boolean; assigneeId: string | null; order: number }[] = [];
      const activities: { id: string; taskId: string; userId: string; type: string; data: string; createdAt: Date }[] = [];

      for (const t of batch) {
        const id = idMap.get(t.id)!;
        const list = homeList.get(t.id)!;
        const statusName = String(t.status?.status ?? '').toLowerCase();
        const status =
          list.statuses.find((s) => s.name.toLowerCase() === statusName) ??
          list.statuses.find((s) => s.type === (STATUS_TYPE[String(t.status?.type)] ?? 'active')) ??
          list.statuses[0];
        const createdAt = msToDate(t.date_created) ?? now;
        const dueDate = msToDate(t.due_date);
        const done = status.type === 'done' || status.type === 'closed';
        const creatorId = await userOr(t.creator);
        const description = t.markdown_description ? mdToHtml(t.markdown_description) : textToHtml(t.text_content ?? t.description);
        const estimate = num(t.time_estimate);
        rows.push({
          id,
          seq: ++seq,
          workspaceId: ws.id,
          listId: list.id,
          parentId: t.parent && idMap.has(t.parent) ? idMap.get(t.parent)! : null,
          name: String(t.name || 'Untitled task').slice(0, 500),
          description,
          statusId: status.id,
          priority: priorityOf(t.priority),
          startDate: msToDate(t.start_date),
          dueDate,
          // Imported due dates were already handled in ClickUp — don't fire reminders for them.
          remindedDueAt: dueDate,
          timeEstimate: estimate && estimate > 0 ? Math.round(estimate / 60000) : null,
          points: num(t.points),
          order: num(t.orderindex) ?? seq * 1000,
          archived: !!t.archived,
          creatorId,
          createdAt,
          updatedAt: msToDate(t.date_updated) ?? createdAt,
          closedAt: done ? (msToDate(t.date_closed) ?? msToDate(t.date_done) ?? createdAt) : null,
        });

        const people = new Set<string>();
        for (const a of t.assignees ?? []) {
          const uid = (await ensureUser(a))?.id;
          if (uid && !people.has(`a${uid}`)) (people.add(`a${uid}`), assignees.push({ taskId: id, userId: uid }));
        }
        for (const w of [t.creator, ...(t.watchers ?? []), ...(t.assignees ?? [])]) {
          const uid = (await ensureUser(w))?.id;
          if (uid && !people.has(`w${uid}`)) (people.add(`w${uid}`), watchers.push({ taskId: id, userId: uid }));
        }
        for (const tag of t.tags ?? []) {
          const tagId = tagIdByName.get(String(typeof tag === 'string' ? tag : tag?.name ?? '').trim().toLowerCase().slice(0, 60));
          if (tagId && !taskTags.some((x) => x.taskId === id && x.tagId === tagId)) taskTags.push({ taskId: id, tagId });
        }
        for (const cf of t.custom_fields ?? []) {
          const f = fieldMap.get(cf.id);
          if (!f) continue;
          const v = fieldValue(f.cuType, cf.value, f.options);
          if (v !== undefined) values.push({ id: randomUUID(), taskId: id, fieldId: f.id, value: JSON.stringify(v) });
        }
        for (const [ci, cl] of (t.checklists ?? []).entries()) {
          const checklistId = randomUUID();
          checklists.push({ id: checklistId, taskId: id, name: String(cl.name || 'Checklist').slice(0, 200), order: num(cl.orderindex) ?? ci * 1000 });
          // Items may be nested (children) or flat with parent ids; flatten in display order.
          const flat: any[] = [];
          const walk = (list: any[], prefix: string) => {
            for (const it of [...list].sort((a, b) => (num(a.orderindex) ?? 0) - (num(b.orderindex) ?? 0))) {
              if (!it || flat.some((x) => x.id === it.id)) continue;
              flat.push({ ...it, name: prefix + (it.name ?? '') });
              if (Array.isArray(it.children) && it.children.length && typeof it.children[0] === 'object') walk(it.children, prefix + '↳ ');
            }
          };
          walk(cl.items ?? [], '');
          for (const [ii, it] of flat.entries()) {
            items.push({
              id: randomUUID(),
              checklistId,
              name: String(it.name || 'Item').slice(0, 500),
              resolved: !!it.resolved,
              assigneeId: it.assignee ? ((await ensureUser(it.assignee))?.id ?? null) : null,
              order: ii * 1000,
            });
          }
        }
        activities.push({ id: randomUUID(), taskId: id, userId: creatorId, type: 'created', data: '{}', createdAt });
        activities.push({
          id: randomUUID(),
          taskId: id,
          userId: importer.id,
          type: 'imported',
          data: JSON.stringify({ source: 'ClickUp', customId: t.custom_id ?? null, url: t.url ?? null }),
          createdAt: now,
        });
      }

      await prisma.task.createMany({ data: rows });
      if (assignees.length) await prisma.taskAssignee.createMany({ data: assignees, skipDuplicates: true });
      if (watchers.length) await prisma.taskWatcher.createMany({ data: watchers, skipDuplicates: true });
      if (taskTags.length) await prisma.taskTag.createMany({ data: taskTags, skipDuplicates: true });
      if (values.length) await prisma.customFieldValue.createMany({ data: values, skipDuplicates: true });
      if (checklists.length) await prisma.checklist.createMany({ data: checklists });
      if (items.length) await prisma.checklistItem.createMany({ data: items });
      await prisma.activity.createMany({ data: activities });
      saved += rows.length;
      rep.inc(level === 0 ? 'tasks' : 'subtasks', rows.length);
      rep.inc('checklists', checklists.length);
      await rep.step(saved / Math.max(1, all.length));
    }
  }
  await prisma.workspace.update({ where: { id: ws.id }, data: { taskSeq: seq } });

  // Dependencies ("waiting on") and links.
  const deps = new Map<string, { id: string; taskId: string; dependsOnId: string; type: string }>();
  for (const t of all) {
    for (const d of t.dependencies ?? []) {
      const [a, b] = typeof d === 'string' ? [t.id, d] : [String(d.task_id ?? t.id), String(d.depends_on ?? '')];
      if (idMap.has(a) && idMap.has(b) && a !== b) {
        const key = `${a}>${b}`;
        if (!deps.has(key)) deps.set(key, { id: randomUUID(), taskId: idMap.get(a)!, dependsOnId: idMap.get(b)!, type: 'waiting_on' });
      }
    }
    for (const l of t.linked_tasks ?? []) {
      const other = typeof l === 'string' ? l : String(l.link_id === t.id ? l.task_id : (l.link_id ?? l.task_id));
      if (!idMap.has(other) || other === t.id) continue;
      const [a, b] = [t.id, other].sort();
      const key = `${a}~${b}`;
      if (!deps.has(key) && !deps.has(`${a}>${b}`) && !deps.has(`${b}>${a}`))
        deps.set(key, { id: randomUUID(), taskId: idMap.get(a)!, dependsOnId: idMap.get(b)!, type: 'linked' });
    }
  }
  if (deps.size) await prisma.taskDependency.createMany({ data: [...deps.values()], skipDuplicates: true });
  rep.inc('dependencies', deps.size);
  rep.info(`${rep.stats.tasks ?? 0} tasks and ${rep.stats.subtasks ?? 0} subtasks saved`);

  /* ---------- 7. Comments ---------- */
  if (options.comments) {
    await rep.startPhase('Copying comments', 48, 70);
    let processed = 0;
    await pool(all, 3, async (t) => {
      try {
        const comments = await fetchComments(cu, t.id);
        const taskId = idMap.get(t.id)!;
        const toRow = async (c: any, parentId: string | null) => {
          const author = await ensureUser(c.user);
          const reactions: Record<string, string[]> = {};
          for (const r of c.reactions ?? []) {
            const emoji = emojiOf(typeof r === 'string' ? r : r?.reaction);
            const uid = typeof r === 'object' && r?.user ? (await ensureUser(r.user))?.id : null;
            if (emoji && uid) reactions[emoji] = [...new Set([...(reactions[emoji] ?? []), uid])];
          }
          const createdAt = msToDate(c.date) ?? now;
          return {
            id: randomUUID(),
            taskId,
            userId: author?.id ?? importer.id,
            parentId,
            body: commentToHtml(c.comment, c.comment_text, (cuId) => userMap.get(cuId) ?? null) || '<p></p>',
            resolved: !!c.resolved,
            reactions: JSON.stringify(reactions),
            createdAt,
            updatedAt: createdAt,
          };
        };
        const roots = [];
        const replies = [];
        for (const c of comments) {
          const row = await toRow(c, null);
          roots.push(row);
          if (Number(c.reply_count) > 0) {
            try {
              const res = await cu.get(`/api/v2/comment/${c.id}/reply`);
              for (const r of res?.comments ?? []) replies.push(await toRow(r, row.id));
            } catch (e) {
              if (e instanceof ImportCancelled) throw e;
              rep.warn(`Replies for a comment on "${t.name}" unavailable (${describe(e)})`);
            }
          }
        }
        if (roots.length) await prisma.comment.createMany({ data: roots });
        if (replies.length) await prisma.comment.createMany({ data: replies });
        rep.inc('comments', roots.length + replies.length);
      } catch (e) {
        if (e instanceof ImportCancelled) throw e;
        rep.warn(`Comments for "${t.name}" skipped (${describe(e)})`);
      }
      await rep.step(++processed / Math.max(1, all.length));
    });
  }

  /* ---------- 8. Attachments ---------- */
  if (options.attachments) {
    await rep.startPhase('Copying attachments', 70, 82);
    let processed = 0;
    await pool(all, 3, async (t) => {
      try {
        const full = await cu.get(`/api/v2/task/${t.id}`);
        const rows = [];
        for (const a of full?.attachments ?? []) {
          if (a?.deleted || a?.is_folder) continue;
          const url = String(a.url_w_host || a.url || '');
          if (!url) continue;
          const name = String(a.title || `attachment${a.extension ? '.' + a.extension : ''}`).slice(0, 255);
          const base = {
            id: randomUUID(),
            taskId: idMap.get(t.id)!,
            userId: (await ensureUser(a.user))?.id ?? importer.id,
            name,
            createdAt: msToDate(a.date) ?? now,
          };
          let stored = false;
          if (cu.canDownload(url)) {
            try {
              const file = await cu.download(url, MAX_FILE_BYTES);
              if (file) {
                const fname = storedName(name);
                await fs.promises.writeFile(path.join(UPLOAD_DIR, fname), file.buffer);
                rows.push({ ...base, url: `/uploads/${fname}`, size: file.buffer.length, mimeType: String(a.mimetype || file.contentType).slice(0, 120) });
                rep.inc('files');
                stored = true;
              } else rep.warn(`"${name}" on "${t.name}" is larger than 50 MB — kept as a link`);
            } catch (e) {
              if (e instanceof ImportCancelled) throw e;
              rep.warn(`"${name}" on "${t.name}" could not be downloaded (${describe(e)}) — kept as a link`);
            }
          }
          if (!stored) {
            rows.push({ ...base, url, size: Math.max(0, Math.round(num(a.size) ?? 0)), mimeType: String(a.mimetype || 'application/octet-stream').slice(0, 120) });
            rep.inc('links');
          }
        }
        if (rows.length) await prisma.attachment.createMany({ data: rows });
      } catch (e) {
        if (e instanceof ImportCancelled) throw e;
        rep.warn(`Attachments for "${t.name}" skipped (${describe(e)})`);
      }
      await rep.step(++processed / Math.max(1, all.length));
    });
  }

  /* ---------- 9. Time tracking ---------- */
  if (options.timeEntries) {
    await rep.startPhase('Copying time tracking', 82, 87);
    try {
      const earliest = Math.min(Date.now() - 30 * 86400000, ...all.map((t) => Number(t.date_created) || Date.now()));
      const assignee = [...rosterIds].join(',');
      let useAssignee = !!assignee;
      const seen = new Set<string>();
      const windowMs = 30 * 86400000;
      const windows = Math.ceil((Date.now() - earliest) / windowMs);
      for (let w = 0, start = earliest; start < Date.now(); w++, start += windowMs) {
        const query = { start_date: start, end_date: Math.min(Date.now(), start + windowMs), assignee: useAssignee ? assignee : undefined };
        let res: any;
        try {
          res = await cu.get(`/api/v2/team/${teamId}/time_entries`, query);
        } catch (e) {
          if (e instanceof ClickUpError && useAssignee && [400, 401, 403].includes(e.status)) {
            useAssignee = false;
            rep.warn('Only Workspace owners/admins can export everyone’s time — importing your own time entries only');
            res = await cu.get(`/api/v2/team/${teamId}/time_entries`, { ...query, assignee: undefined });
          } else throw e;
        }
        const rows = [];
        for (const e of res?.data ?? []) {
          const duration = num(e.duration) ?? 0;
          const taskId = idMap.get(String(e.task?.id ?? ''));
          if (!taskId || duration <= 0 || seen.has(String(e.id))) continue; // skip running timers & unknown tasks
          seen.add(String(e.id));
          const startedAt = msToDate(e.start) ?? now;
          rows.push({
            id: randomUUID(),
            taskId,
            userId: (await ensureUser(e.user))?.id ?? importer.id,
            startedAt,
            endedAt: msToDate(e.end) ?? new Date(startedAt.getTime() + duration),
            duration: Math.max(1, Math.round(duration / 1000)),
            description: String(e.description ?? '').slice(0, 1000),
            billable: !!e.billable,
            createdAt: startedAt,
          });
        }
        if (rows.length) await prisma.timeEntry.createMany({ data: rows });
        rep.inc('timeEntries', rows.length);
        await rep.step((w + 1) / Math.max(1, windows));
      }
    } catch (e) {
      if (e instanceof ImportCancelled) throw e;
      rep.warn(`Time tracking skipped (${describe(e)})`);
    }
  }

  /* ---------- 10. Docs ---------- */
  if (options.docs) {
    await rep.startPhase('Copying Docs', 87, 94);
    try {
      const docs: any[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 200; page++) {
        const res = await cu.get(`/api/v3/workspaces/${teamId}/docs`, { limit: 100, cursor });
        docs.push(...(res?.docs ?? []).filter((d: any) => !d.deleted && (options.archived || !d.archived)));
        cursor = res?.next_cursor || undefined;
        if (!cursor || !(res?.docs ?? []).length) break;
      }
      for (const [i, d] of docs.entries()) {
        try {
          const res = await cu.get(`/api/v3/workspaces/${teamId}/docs/${d.id}/pages`, { max_page_depth: -1, content_format: 'text/md' });
          const pages: any[] = (Array.isArray(res) ? res : (res?.pages ?? [])).filter((p: any) => !p.deleted);
          const creatorId = await userOr({ id: d.creator });
          const spaceId = String(d.parent?.type) === '4' ? (spaceMap.get(String(d.parent?.id)) ?? null) : null;
          const single = pages.length === 1;
          const rootId = randomUUID();
          const created = msToDate(d.date_created) ?? now;
          await prisma.doc.create({
            data: {
              id: rootId,
              workspaceId: ws.id,
              spaceId,
              title: String(d.name || 'Untitled').slice(0, 300),
              content: single ? mdToHtml(pages[0].content) : '',
              creatorId,
              order: (i + 1) * 1000,
              archived: !!d.archived,
              createdAt: created,
              updatedAt: msToDate(d.date_updated) ?? created,
            },
          });
          rep.inc('docs');
          const addPages = async (list: any[], parentId: string) => {
            for (const [pi, p] of list.entries()) {
              if (p.deleted) continue;
              const id = randomUUID();
              const pc = msToDate(p.date_created) ?? created;
              await prisma.doc.create({
                data: {
                  id,
                  workspaceId: ws.id,
                  spaceId,
                  parentId,
                  title: String(p.name || 'Untitled page').slice(0, 300),
                  content: mdToHtml(p.content),
                  creatorId: p.creator_id ? await userOr({ id: p.creator_id }) : creatorId,
                  order: (pi + 1) * 1000,
                  createdAt: pc,
                  updatedAt: msToDate(p.date_updated) ?? pc,
                },
              });
              rep.inc('docPages');
              if (Array.isArray(p.pages) && p.pages.length) await addPages(p.pages, id);
            }
          };
          await addPages(single ? (pages[0].pages ?? []) : pages, rootId);
        } catch (e) {
          if (e instanceof ImportCancelled) throw e;
          rep.warn(`Doc "${d.name}" skipped (${describe(e)})`);
        }
        await rep.step((i + 1) / Math.max(1, docs.length));
      }
    } catch (e) {
      if (e instanceof ImportCancelled) throw e;
      rep.warn(`Docs skipped (${describe(e)})`);
    }
  }

  /* ---------- 11. Goals ---------- */
  if (options.goals) {
    await rep.startPhase('Copying Goals', 94, 96);
    try {
      const res = await cu.get(`/api/v2/team/${teamId}/goal`, { include_completed: true });
      const folderName = new Map<string, string>();
      const goals = new Map<string, any>();
      for (const g of res?.goals ?? []) goals.set(g.id, g);
      for (const f of res?.folders ?? []) {
        folderName.set(String(f.id), f.name);
        for (const g of f.goals ?? []) goals.set(g.id, { ...g, folder_id: g.folder_id ?? f.id });
      }
      let gi = 0;
      for (const g of goals.values()) {
        try {
          const full = (await cu.get(`/api/v2/goal/${g.id}`))?.goal ?? g;
          const goalId = randomUUID();
          await prisma.goal.create({
            data: {
              id: goalId,
              workspaceId: ws.id,
              name: String(full.name || 'Goal').slice(0, 200),
              description: stripMarkdown(full.description, 2000),
              color: normColor(full.color, gi),
              folder: folderName.get(String(full.folder_id ?? g.folder_id)) ?? null,
              dueDate: msToDate(full.due_date),
              ownerId: await userOr(full.owner ?? full.owners?.[0] ?? full.creator),
              createdAt: msToDate(full.date_created) ?? now,
            },
          });
          rep.inc('goals');
          const targets = [];
          for (const [ki, k] of (Array.isArray(full.key_results) ? full.key_results : []).entries()) {
            if (!k || typeof k !== 'object') continue;
            const kind = String(k.type ?? 'number');
            const listId = (k.list_ids ?? []).map((x: any) => listByCu.get(String(x))?.id).find(Boolean) ?? null;
            const type = kind === 'boolean' ? 'boolean' : kind === 'currency' ? 'currency' : listId && kind === 'automatic' ? 'task' : 'number';
            targets.push({
              id: randomUUID(),
              goalId,
              name: String(k.name || 'Target').slice(0, 200),
              type,
              startValue: num(k.steps_start) ?? 0,
              targetValue: kind === 'percentage' ? 100 : (num(k.steps_end) ?? 1),
              currentValue: kind === 'boolean' ? (k.completed || num(k.steps_current) ? 1 : 0) : (num(k.steps_current) ?? 0),
              unit: kind === 'percentage' ? '%' : k.unit ? String(k.unit).slice(0, 20) : null,
              listId: type === 'task' ? listId : null,
              order: ki * 1000,
            });
          }
          if (targets.length) await prisma.goalTarget.createMany({ data: targets });
        } catch (e) {
          if (e instanceof ImportCancelled) throw e;
          rep.warn(`Goal "${g.name}" skipped (${describe(e)})`);
        }
        await rep.step(++gi / Math.max(1, goals.size));
      }
    } catch (e) {
      if (e instanceof ImportCancelled) throw e;
      rep.warn(`Goals skipped (${describe(e)})`);
    }
  }

  /* ---------- 12. Chat ---------- */
  const usedChannelNames = new Set<string>();
  if (options.chat) {
    await rep.startPhase('Copying Chat channels', 96, 99);
    try {
      const channels: any[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 50; page++) {
        const res = await cu.get(`/api/v3/workspaces/${teamId}/chat/channels`, { limit: 100, cursor, description_format: 'text/md' });
        channels.push(...(res?.data ?? []));
        cursor = res?.next_cursor || undefined;
        if (!cursor || !(res?.data ?? []).length) break;
      }
      // DMs and private channels would become visible to the whole workspace here — leave them out.
      const publicChannels = channels.filter((c) => (c.type ?? 'CHANNEL') === 'CHANNEL' && c.visibility !== 'PRIVATE' && !c.archived);
      const skipped = channels.length - publicChannels.length;
      if (skipped) rep.info(`${skipped} private channel(s)/DMs not imported (they would be visible to everyone)`);
      for (const [ci, c] of publicChannels.entries()) {
        let name = String(c.name || 'channel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'channel';
        while (usedChannelNames.has(name)) name += '-2';
        usedChannelNames.add(name);
        const channelId = randomUUID();
        await prisma.chatChannel.create({
          data: { id: channelId, workspaceId: ws.id, name, description: stripMarkdown(c.description ?? c.topic, 300), createdAt: msToDate(c.created_at) ?? now },
        });
        rep.inc('channels');
        const messages: any[] = [];
        let mc: string | undefined;
        for (let page = 0; page < 50; page++) {
          const res = await cu.get(`/api/v3/workspaces/${teamId}/chat/channels/${c.id}/messages`, { limit: 100, cursor: mc, content_format: 'text/md' });
          messages.push(...(res?.data ?? []));
          mc = res?.next_cursor || undefined;
          if (!mc || !(res?.data ?? []).length) break;
        }
        const rows = [];
        for (const m of messages.reverse()) {
          const body = mdToHtml(typeof m.content === 'string' ? m.content : m.content?.text ?? '');
          if (!body) continue;
          const createdAt = msToDate(m.date) ?? now;
          rows.push({
            id: randomUUID(),
            channelId,
            userId: await userOr({ id: m.user_id, username: 'Former member' }),
            body,
            reactions: '{}',
            createdAt,
            updatedAt: msToDate(m.date_updated) ?? createdAt,
          });
        }
        for (const batch of chunks(rows, 500)) await prisma.chatMessage.createMany({ data: batch });
        rep.inc('messages', rows.length);
        await rep.step((ci + 1) / Math.max(1, publicChannels.length));
      }
    } catch (e) {
      if (e instanceof ImportCancelled) throw e;
      rep.warn(`Chat skipped (${describe(e)})`);
    }
  }
  if (!usedChannelNames.has('general')) {
    await prisma.chatChannel.create({ data: { workspaceId: ws.id, name: 'general', description: 'Company-wide chat' } });
  }

  await rep.startPhase('Finishing up', 99, 100);
  return ws.id;
}

/** All comments on a task (ClickUp returns 25 at a time, newest first; page with start + start_id). */
async function fetchComments(cu: ClickUpClient, taskId: string) {
  const out: any[] = [];
  const seen = new Set<string>();
  let start: string | undefined;
  let startId: string | undefined;
  for (let i = 0; i < 400; i++) {
    const res = await cu.get(`/api/v2/task/${taskId}/comment`, start ? { start, start_id: startId } : {});
    const batch: any[] = res?.comments ?? [];
    const fresh = batch.filter((c) => !seen.has(String(c.id)));
    fresh.forEach((c) => seen.add(String(c.id)));
    out.push(...fresh);
    if (batch.length < 25 || !fresh.length) break;
    const last = batch[batch.length - 1];
    start = String(last.date);
    startId = String(last.id);
  }
  return out.reverse(); // oldest first
}

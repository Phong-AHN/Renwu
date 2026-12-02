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
import { emitToUser, invalidate, joinUserToWorkspace } from '../../lib/realtime.js';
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
  /** Sync only: overwrite tasks that already exist with ClickUp's values (default: only fill gaps). */
  overwrite: boolean;
  /** Sync only: members to take out of the workspace because they are no longer in the ClickUp Workspace. */
  removeMemberIds?: string[];
}

const placeholderEmail = (cuId: unknown) => `clickup-${cuId}@import.renwu.local`;

/** E-mail addresses (as stored in Renwu) of the people currently in a ClickUp Workspace. */
function rosterEmails(team: any): Set<string> {
  const out = new Set<string>();
  for (const m of team?.members ?? []) {
    const u = m?.user ?? m;
    if (!u?.id) continue;
    out.add(placeholderEmail(u.id));
    if (u.email) out.add(String(u.email).trim().toLowerCase());
  }
  return out;
}

/**
 * Members of a previously imported workspace who are no longer in the ClickUp Workspace
 * (left or were deactivated there). The owner and the person running the sync always stay.
 */
export async function formerMembersOf(workspaceId: string, team: any, keepUserId: string) {
  const active = rosterEmails(team);
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId, role: { not: 'owner' }, userId: { not: keepUserId } },
    include: { user: { select: { id: true, name: true, email: true, color: true, avatarUrl: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.filter((r) => !active.has(r.user.email.toLowerCase())).map((r) => ({ ...r.user, role: r.role }));
}

export const DEFAULT_OPTIONS: ImportOptions = {
  archived: true,
  comments: true,
  attachments: true,
  timeEntries: true,
  docs: true,
  goals: true,
  chat: true,
  overwrite: false,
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
    const target = job.mode === 'sync' ? job.workspaceId : null;
    if (job.mode === 'sync' && !target) throw new Error('No workspace selected to sync into.');
    const workspaceId = await importTeam(cu, job.userId, job.externalId, options, rep, jobId, target);
    rep.progress = 100;
    rep.phase = 'Done';
    const secs = Math.round((Date.now() - job.createdAt.getTime()) / 1000);
    rep.info(`${target ? 'Sync' : 'Import'} finished in ${secs < 90 ? `${secs}s` : `${Math.round(secs / 60)} min`} · ${cu.requests} ClickUp requests`);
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
  path: string;
  statuses: StatusRow[];
}

export interface ReportRow {
  listId: string;
  path: string;
  clickup: { tasks: number; closed: number; subtasks: number; due: number };
  renwu: { tasks: number; closed: number; subtasks: number; due: number };
}

/** Find an existing row by external id, else by name among rows not matched yet (used when syncing). */
function claim<T extends { id: string; name: string; externalId: string | null }>(rows: T[], extId: string, name: string, claimed: Set<string>, extra: (r: T) => boolean = () => true) {
  const lname = name.toLowerCase();
  const r =
    rows.find((x) => x.externalId === extId && extra(x)) ??
    rows.find((x) => !x.externalId && !claimed.has(x.id) && x.name.toLowerCase() === lname && extra(x));
  if (r) claimed.add(r.id);
  return r;
}

const isBlankHtml = (h: string | null | undefined) => !h || !h.replace(/<[^>]+>/g, '').trim();

async function importTeam(
  cu: ClickUpClient,
  importerId: string,
  teamId: string,
  options: ImportOptions,
  rep: Reporter,
  jobId: string,
  targetWsId: string | null = null,
) {
  const syncing = !!targetWsId;
  const claimed = new Set<string>();
  /* ---------- 1. Connect ---------- */
  await rep.startPhase('Connecting to ClickUp', 0, 2);
  const me = (await cu.get('/api/v2/user'))?.user;
  const team = ((await cu.get('/api/v2/team'))?.teams ?? []).find((t: any) => String(t.id) === String(teamId));
  if (!team) throw new Error('This ClickUp Workspace is no longer accessible with the provided token.');

  /* ---------- 2. Workspace & members ---------- */
  await rep.startPhase(syncing ? 'Checking workspace and members' : 'Creating workspace and members', 2, 5);
  let ws;
  if (syncing) {
    ws = await prisma.workspace.findUnique({ where: { id: targetWsId! } });
    if (!ws) throw new Error('The workspace to sync into no longer exists.');
    rep.info(
      `Syncing into "${ws.name}": missing items are added${options.overwrite ? ' and existing tasks are updated from ClickUp' : ', items already in Renwu are kept as they are'}`,
    );
  } else {
    const existingNames = new Set(
      (await prisma.workspaceMember.findMany({ where: { userId: importerId }, include: { workspace: true } })).map((m) => m.workspace.name),
    );
    const wsName = existingNames.has(team.name) ? `${team.name} (ClickUp import)` : team.name;
    ws = await prisma.workspace.create({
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
  }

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
    const email = String(cuUser.email || placeholderEmail(key)).trim().toLowerCase();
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
    const mapped = { id: user.id, name: user.name };
    userMap.set(key, mapped);
    // Only people currently in the ClickUp Workspace become members. Former members still get an
    // account so their tasks, comments and history show who did what, but they don't join.
    if (rosterIds.has(key)) {
      await prisma.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } },
        create: { workspaceId: ws.id, userId: user.id, role },
        update: {},
      });
      rep.inc('members');
    } else rep.inc('formerMembers');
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

  if (syncing && options.removeMemberIds?.length) {
    // Re-check against the live roster: only people who really left ClickUp are removed.
    const former = new Map((await formerMembersOf(ws.id, team, importerId)).map((u) => [u.id, u]));
    const gone = options.removeMemberIds.filter((id) => former.has(id));
    if (gone.length) {
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: ws.id, userId: { in: gone } } });
      await prisma.spaceMember.deleteMany({ where: { userId: { in: gone }, space: { workspaceId: ws.id } } });
      await prisma.chatChannelMember.deleteMany({ where: { userId: { in: gone }, channel: { workspaceId: ws.id } } });
      rep.inc('membersRemoved', gone.length);
      rep.info(`Removed ${gone.length} former member(s) no longer in ClickUp: ${gone.map((id) => former.get(id)!.name).join(', ')} — their tasks, comments and history are kept`);
      invalidate(ws.id, [['bootstrap', ws.id], ['tasks']]);
    }
    const skipped = options.removeMemberIds.length - gone.length;
    if (skipped) rep.warn(`${skipped} selected member(s) were kept because they are still in ClickUp or own the workspace`);
  }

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

  // Existing structure (sync mode): matched by ClickUp id, falling back to names.
  const ex = syncing
    ? {
        spaces: await prisma.space.findMany({ where: { workspaceId: ws.id }, select: { id: true, name: true, externalId: true } }),
        folders: await prisma.folder.findMany({ where: { space: { workspaceId: ws.id } }, select: { id: true, name: true, externalId: true, spaceId: true } }),
        lists: await prisma.list.findMany({ where: { space: { workspaceId: ws.id } }, select: { id: true, name: true, externalId: true, spaceId: true, folderId: true } }),
        statuses: await prisma.status.findMany({
          where: { OR: [{ space: { workspaceId: ws.id } }, { list: { space: { workspaceId: ws.id } } }] },
          select: { id: true, name: true, type: true, order: true, spaceId: true, listId: true },
          orderBy: { order: 'asc' },
        }),
      }
    : null;

  /** Add ClickUp statuses missing from an existing set (sync) — returns the full set. */
  const syncStatuses = async (raw: any[] | undefined, owner: { spaceId?: string; listId?: string }, existing: StatusRow[]): Promise<StatusRow[]> => {
    const have = new Set(existing.map((x) => x.name.toUpperCase()));
    const sorted = [...(raw ?? [])].sort((a, b) => (num(a.orderindex) ?? 0) - (num(b.orderindex) ?? 0));
    const missing = sorted.filter((x) => !have.has(String(x.status ?? '').toUpperCase().slice(0, 40)));
    if (!missing.length) return existing;
    const rows = missing.map((x, i) => ({
      id: randomUUID(),
      name: String(x.status ?? `Status ${i + 1}`).toUpperCase().slice(0, 40),
      color: normColor(x.color, i),
      type: STATUS_TYPE[String(x.type)] ?? 'active',
      order: existing.length + i,
      ...owner,
    }));
    await prisma.status.createMany({ data: rows });
    rep.inc('statuses', rows.length);
    return [...existing, ...rows.map(({ id, name, type }) => ({ id, name, type }))];
  };

  const createStatuses = async (raw: any[] | undefined, owner: { spaceId?: string; listId?: string }): Promise<StatusRow[]> => {
    if (ex) {
      const existing = ex.statuses.filter((x) => (owner.listId ? x.listId === owner.listId : x.spaceId === owner.spaceId));
      if (existing.length) return syncStatuses(raw, owner, existing);
    }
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

  const createList = async (raw: any, spaceId: string, folderId: string | null, inherited: StatusRow[], folderStatuses: any[] | null, order: number, prefix: string) => {
    const name = String(raw.name ?? 'List').slice(0, 120);
    const found = ex ? claim(ex.lists, String(raw.id), name, claimed, (x) => x.spaceId === spaceId && x.folderId === folderId) : undefined;
    const id = found?.id ?? randomUUID();
    if (found) {
      await prisma.list.update({ where: { id }, data: { externalId: String(raw.id) } });
      rep.inc('listsMatched');
    } else {
      await prisma.list.create({
        data: {
          id,
          spaceId,
          folderId,
          name,
          description: raw.content ? stripMarkdown(raw.content, 1000) : null,
          color: raw.status?.color ? normColor(raw.status.color) : null,
          order,
          archived: !!raw.archived,
          externalId: String(raw.id),
        },
      });
      rep.inc('lists');
    }
    let statuses = inherited;
    const ownExisting = found && ex ? ex.statuses.filter((x) => x.listId === id) : [];
    if (ownExisting.length) {
      // The list already has its own statuses in Renwu: just add what ClickUp has on top.
      let src: any[] | undefined = folderStatuses ?? undefined;
      if (raw.override_statuses) src = (await cu.get(`/api/v2/list/${raw.id}`).catch(() => null))?.statuses;
      statuses = await syncStatuses(src, { listId: id }, ownExisting);
    } else if (raw.override_statuses) {
      try {
        const full = await cu.get(`/api/v2/list/${raw.id}`);
        statuses = await createStatuses(full?.statuses, { listId: id });
      } catch (e) {
        rep.warn(`List "${raw.name}": could not read its statuses (${describe(e)}) — using the Space statuses`);
      }
    } else if (folderStatuses) {
      statuses = await createStatuses(folderStatuses, { listId: id });
    }
    lists.push({ cuId: String(raw.id), id, spaceId, name: raw.name, path: `${prefix} / ${name}`, statuses });
  };

  for (const [si, sp] of spaces.entries()) {
    const spaceName = String(sp.name ?? 'Space').slice(0, 120);
    const foundSpace = ex ? claim(ex.spaces, String(sp.id), spaceName, claimed) : undefined;
    const spaceId = foundSpace?.id ?? randomUUID();
    spaceMap.set(String(sp.id), spaceId);
    if (foundSpace) {
      await prisma.space.update({ where: { id: spaceId }, data: { externalId: String(sp.id) } });
    } else {
      await prisma.space.create({
        data: {
          id: spaceId,
          workspaceId: ws.id,
          name: spaceName,
          color: normColor(sp.color, si),
          private: !!sp.private,
          order: (si + 1) * 1000,
          archived: !!sp.archived,
          externalId: String(sp.id),
        },
      });
      rep.inc('spaces');
    }
    if (sp.private) {
      // Private in ClickUp → private in Renwu, shared with the people ClickUp lists on the Space.
      const people = new Set([importer.id]);
      for (const m of Array.isArray(sp.members) ? sp.members : []) {
        const cuUser = m?.user ?? m;
        const u = await ensureUser(cuUser);
        if (u && rosterIds.has(String(cuUser?.id))) people.add(u.id);
      }
      await prisma.spaceMember.createMany({ data: [...people].map((userId) => ({ spaceId, userId })), skipDuplicates: true });
      if (!Array.isArray(sp.members))
        rep.warn(`Private Space "${spaceName}": ClickUp did not list its members — only admins see it until you share it (Space menu → Share)`);
    }
    const spaceStatuses = await createStatuses(sp.statuses, { spaceId });

    const folders = await fetchAll(`/api/v2/space/${sp.id}/folder`, 'folders');
    const folderNames = new Map(folders.map((f) => [String(f.id), f.name]));
    for (const [fi, f] of folders.entries()) {
      const parentName = f.parent_folder ? folderNames.get(String(f.parent_folder?.id ?? f.parent_folder)) : null;
      const folderName = String(parentName ? `${parentName} / ${f.name}` : f.name).slice(0, 120);
      const foundFolder = ex ? claim(ex.folders, String(f.id), folderName, claimed, (x) => x.spaceId === spaceId) : undefined;
      const folderId = foundFolder?.id ?? randomUUID();
      if (foundFolder) {
        await prisma.folder.update({ where: { id: folderId }, data: { externalId: String(f.id) } });
      } else {
        await prisma.folder.create({
          data: { id: folderId, spaceId, name: folderName, order: (fi + 1) * 1000, archived: !!f.archived, externalId: String(f.id) },
        });
        rep.inc('folders');
      }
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
      for (const [li, l] of folderLists.entries()) await createList(l, spaceId, folderId, spaceStatuses, folderStatuses, (li + 1) * 1000, `${spaceName} / ${folderName}`);
    }

    const loose = await fetchAll(`/api/v2/space/${sp.id}/list`, 'lists');
    for (const [li, l] of loose.entries()) await createList(l, spaceId, null, spaceStatuses, null, (folders.length + li + 1) * 1000, spaceName);
    await rep.step((si + 1) / Math.max(1, spaces.length));
  }
  rep.info(`${spaces.length} Spaces, ${rep.stats.folders ?? 0} Folders, ${lists.length} Lists`);
  const listByCu = new Map(lists.map((l) => [l.cuId, l]));

  /* ---------- 4. Custom fields ---------- */
  await rep.startPhase('Copying custom fields', 12, 17);
  const defs = new Map<string, { def: any; spaces: Set<string>; lists: Set<string> }>();
  for (const [i, l] of lists.entries()) {
    try {
      const res = await cu.get(`/api/v2/list/${l.cuId}/field`);
      for (const def of res?.fields ?? []) {
        const entry = defs.get(def.id) ?? { def, spaces: new Set<string>(), lists: new Set<string>() };
        entry.spaces.add(l.spaceId);
        entry.lists.add(l.id);
        defs.set(def.id, entry);
      }
    } catch (e) {
      rep.warn(`List "${l.name}": custom fields unavailable (${describe(e)})`);
    }
    await rep.step((i + 1) / Math.max(1, lists.length));
  }
  const fieldMap = new Map<string, { id: string; cuType: string; options: FieldOption[] }>();
  let fieldOrder = 0;
  const exFields = syncing
    ? await prisma.customField.findMany({ where: { workspaceId: ws.id }, select: { id: true, name: true, type: true, externalId: true, config: true, order: true } })
    : [];
  fieldOrder = Math.max(0, ...exFields.map((f) => f.order));
  for (const [cuId, { def, spaces: inSpaces, lists: inLists }] of defs) {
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
    // In ClickUp a field lives on specific Lists/Folders; only show it where ClickUp showed it.
    const spaceId = inSpaces.size === 1 ? [...inSpaces][0] : null;
    const scopeSize = spaceId ? lists.filter((l) => l.spaceId === spaceId).length : lists.length;
    if (inLists.size < scopeSize) config.listIds = [...inLists];
    const name = String(def.name ?? 'Field').slice(0, 80);
    // Earlier imports stored ClickUp Location fields as text: upgrade them in place.
    const found = claim(exFields, cuId, name, claimed, (x) => x.type === type || (type === 'location' && x.type === 'text' && x.externalId === cuId));
    let id: string;
    if (found) {
      id = found.id;
      const old = parseJSON<Record<string, any>>(found.config, {});
      const merged: Record<string, unknown> = { ...old, ...config };
      if (Array.isArray(old.options) && Array.isArray(config.options)) {
        const known = new Set(old.options.map((o: any) => o.id));
        merged.options = [...old.options, ...(config.options as any[]).filter((o) => !known.has(o.id))];
      }
      await prisma.customField.update({ where: { id }, data: { externalId: cuId, spaceId, type, config: JSON.stringify(merged) } });
      rep.inc('customFieldsMatched');
    } else {
      id = randomUUID();
      await prisma.customField.create({
        data: { id, workspaceId: ws.id, spaceId, name, type, config: JSON.stringify(config), order: (fieldOrder += 1000), externalId: cuId },
      });
      rep.inc('customFields');
    }
    fieldMap.set(cuId, { id, cuType: String(def.type), options: opts });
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
  const all = [...tasks.values()];
  const isClosedCu = (t: any) => ['closed', 'done'].includes(String(t.status?.type));
  rep.info(
    `${tasks.size} tasks read from ClickUp: ${all.filter(isClosedCu).length} closed, ${all.filter((t) => t.parent).length} subtasks, ` +
      `${all.filter((t) => msToDate(t.due_date)).length} with a due date`,
  );

  /* ---------- 6. Save tasks ---------- */
  await rep.startPhase(syncing ? 'Saving new and changed tasks' : 'Saving tasks', 40, 48);
  // Users referenced on tasks who are no longer in the Workspace get an account (not a membership).
  for (const t of all) {
    for (const u of [t.creator, ...(t.assignees ?? []), ...(t.watchers ?? [])]) if (u?.id) await ensureUser(u, rosterIds.has(String(u.id)) ? 'member' : 'guest');
  }

  const tagIdByName = new Map<string, string>();
  if (syncing) for (const tg of await prisma.tag.findMany({ where: { workspaceId: ws.id } })) tagIdByName.set(tg.name.toLowerCase(), tg.id);
  const newTags: { id: string; name: string; color: string; workspaceId: string }[] = [];
  const tagName = (tag: any) => String(typeof tag === 'string' ? tag : tag?.name ?? '').trim().toLowerCase().slice(0, 60);
  for (const t of all) {
    for (const tag of t.tags ?? []) {
      const name = tagName(tag);
      if (name && !tagIdByName.has(name)) {
        const id = randomUUID();
        tagIdByName.set(name, id);
        newTags.push({ id, name, color: normColor(tag?.tag_bg, newTags.length), workspaceId: ws.id });
      }
    }
  }
  if (newTags.length) await prisma.tag.createMany({ data: newTags });
  rep.inc('tags', newTags.length);

  // Tasks already in Renwu (sync): by ClickUp id, or through the "imported" activity of older imports.
  type ExistingTask = {
    id: string;
    externalId: string | null;
    parentId: string | null;
    listId: string;
    description: string;
    priority: number | null;
    startDate: Date | null;
    dueDate: Date | null;
    timeEstimate: number | null;
    points: number | null;
    _count: { checklists: number };
  };
  const existing = new Map<string, ExistingTask>();
  if (syncing) {
    const rows: ExistingTask[] = await prisma.task.findMany({
      where: { workspaceId: ws.id },
      select: {
        id: true,
        externalId: true,
        parentId: true,
        listId: true,
        description: true,
        priority: true,
        startDate: true,
        dueDate: true,
        timeEstimate: true,
        points: true,
        _count: { select: { checklists: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const r of rows) if (r.externalId) existing.set(r.externalId, r);
    const acts = await prisma.activity.findMany({ where: { type: 'imported', task: { workspaceId: ws.id, externalId: null } }, select: { taskId: true, data: true } });
    const byRef = new Map<string, string>();
    for (const a of acts) {
      const d = parseJSON<Record<string, any>>(a.data, {});
      if (d.customId) byRef.set(`custom:${d.customId}`, a.taskId);
      const m = /\/t\/([^/?#]+)$/.exec(String(d.url ?? ''));
      if (m) byRef.set(`id:${m[1]}`, a.taskId);
    }
    // Exact ClickUp ids first, custom ids second; a Renwu task can only stand for one ClickUp task.
    const taken = new Set([...existing.values()].map((r) => r.id));
    for (const pass of ['id', 'custom'] as const) {
      for (const t of all) {
        if (existing.has(t.id)) continue;
        const tid = pass === 'id' ? byRef.get(`id:${t.id}`) : t.custom_id ? byRef.get(`custom:${t.custom_id}`) : undefined;
        const row = tid ? byId.get(tid) : undefined;
        if (row && !taken.has(row.id)) {
          existing.set(t.id, row);
          taken.add(row.id);
        }
      }
    }
    rep.info(`${existing.size} of ${all.length} ClickUp tasks are already in Renwu`);
  }

  const idMap = new Map<string, string>(all.map((t) => [t.id, existing.get(t.id)?.id ?? randomUUID()]));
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

  let saved = 0;
  const now = new Date();
  for (const level of [...levels.keys()].sort((a, b) => a - b)) {
    for (const batch of chunks(levels.get(level)!, 250)) {
      const fresh = batch.filter((t) => !existing.has(t.id));
      let seq = fresh.length
        ? (await prisma.workspace.update({ where: { id: ws.id }, data: { taskSeq: { increment: fresh.length } } })).taskSeq - fresh.length
        : 0;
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
        const cur = existing.get(t.id);
        const list = homeList.get(t.id)!;
        const statusName = String(t.status?.status ?? '').toLowerCase();
        const status =
          list.statuses.find((x) => x.name.toLowerCase() === statusName) ??
          list.statuses.find((x) => x.type === (STATUS_TYPE[String(t.status?.type)] ?? 'active')) ??
          list.statuses[0];
        const createdAt = msToDate(t.date_created) ?? now;
        const dueDate = msToDate(t.due_date);
        const startDate = msToDate(t.start_date);
        const done = status.type === 'done' || status.type === 'closed';
        const description = t.markdown_description ? mdToHtml(t.markdown_description) : textToHtml(t.text_content ?? t.description);
        const estimate = num(t.time_estimate);
        const want = {
          listId: list.id,
          parentId: t.parent && idMap.has(t.parent) ? idMap.get(t.parent)! : null,
          name: String(t.name || 'Untitled task').slice(0, 500),
          description,
          statusId: status.id,
          priority: priorityOf(t.priority),
          startDate,
          startDateTime: !!startDate && t.start_date_time === true,
          dueDate,
          dueDateTime: !!dueDate && t.due_date_time === true,
          timeEstimate: estimate && estimate > 0 ? Math.round(estimate / 60000) : null,
          points: num(t.points),
          archived: !!t.archived,
          closedAt: done ? (msToDate(t.date_closed) ?? msToDate(t.date_done) ?? createdAt) : null,
        };

        if (!cur) {
          rows.push({
            id,
            seq: ++seq,
            workspaceId: ws.id,
            ...want,
            // Imported due dates were already handled in ClickUp — don't fire reminders for them.
            remindedDueAt: dueDate,
            order: num(t.orderindex) ?? seq * 1000,
            creatorId: await userOr(t.creator),
            createdAt,
            updatedAt: msToDate(t.date_updated) ?? createdAt,
            externalId: String(t.id),
          });
        } else {
          const data: Record<string, unknown> = {};
          if (cur.externalId !== String(t.id)) data.externalId = String(t.id);
          if (options.overwrite) {
            Object.assign(data, want, { remindedDueAt: dueDate });
            if (!want.parentId && cur.parentId) delete data.parentId; // keep Renwu-only nesting
          } else {
            if (!cur.dueDate && dueDate) Object.assign(data, { dueDate, dueDateTime: want.dueDateTime, remindedDueAt: dueDate });
            if (!cur.startDate && startDate) Object.assign(data, { startDate, startDateTime: want.startDateTime });
            if (cur.timeEstimate === null && want.timeEstimate !== null) data.timeEstimate = want.timeEstimate;
            if (cur.points === null && want.points !== null) data.points = want.points;
            if (cur.priority === null && want.priority !== null) data.priority = want.priority;
            if (isBlankHtml(cur.description) && !isBlankHtml(description)) data.description = description;
            if (!cur.parentId && want.parentId && want.parentId !== id) data.parentId = want.parentId;
          }
          if (Object.keys(data).length) {
            await prisma.task.update({ where: { id }, data });
            if (Object.keys(data).some((k) => k !== 'externalId')) rep.inc('tasksUpdated');
          }
        }

        const people = new Set<string>();
        for (const a of t.assignees ?? []) {
          const uid = (await ensureUser(a))?.id;
          if (uid && !people.has(`a${uid}`)) (people.add(`a${uid}`), assignees.push({ taskId: id, userId: uid }));
        }
        for (const w of [t.creator, ...(t.watchers ?? []), ...(t.assignees ?? [])]) {
          const uid = (await ensureUser(w))?.id;
          if (uid && !people.has(`w${uid}`)) (people.add(`w${uid}`), watchers.push({ taskId: id, userId: uid }));
        }
        const myTags: string[] = [];
        for (const tag of t.tags ?? []) {
          const tagId = tagIdByName.get(tagName(tag));
          if (tagId && !myTags.includes(tagId)) (myTags.push(tagId), taskTags.push({ taskId: id, tagId }));
        }
        if (cur && options.overwrite) {
          await prisma.taskAssignee.deleteMany({ where: { taskId: id, userId: { notIn: assignees.filter((a) => a.taskId === id).map((a) => a.userId) } } });
          await prisma.taskTag.deleteMany({ where: { taskId: id, tagId: { notIn: myTags } } });
        }
        for (const cf of t.custom_fields ?? []) {
          const f = fieldMap.get(cf.id);
          if (!f) continue;
          const v = fieldValue(f.cuType, cf.value, f.options);
          if (v === undefined) continue;
          if (cur && options.overwrite) {
            await prisma.customFieldValue.upsert({
              where: { taskId_fieldId: { taskId: id, fieldId: f.id } },
              create: { taskId: id, fieldId: f.id, value: JSON.stringify(v) },
              update: { value: JSON.stringify(v) },
            });
          } else values.push({ id: randomUUID(), taskId: id, fieldId: f.id, value: JSON.stringify(v) });
        }
        if (!cur || cur._count.checklists === 0) {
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
        }
        if (!cur) {
          activities.push({ id: randomUUID(), taskId: id, userId: await userOr(t.creator), type: 'created', data: '{}', createdAt });
          activities.push({
            id: randomUUID(),
            taskId: id,
            userId: importer.id,
            type: 'imported',
            data: JSON.stringify({ source: 'ClickUp', customId: t.custom_id ?? null, url: t.url ?? null }),
            createdAt: now,
          });
        }
      }

      if (rows.length) await prisma.task.createMany({ data: rows });
      if (assignees.length) await prisma.taskAssignee.createMany({ data: assignees, skipDuplicates: true });
      if (watchers.length) await prisma.taskWatcher.createMany({ data: watchers, skipDuplicates: true });
      if (taskTags.length) await prisma.taskTag.createMany({ data: taskTags, skipDuplicates: true });
      if (values.length) await prisma.customFieldValue.createMany({ data: values, skipDuplicates: true });
      if (checklists.length) await prisma.checklist.createMany({ data: checklists });
      if (items.length) await prisma.checklistItem.createMany({ data: items });
      if (activities.length) await prisma.activity.createMany({ data: activities });
      saved += batch.length;
      rep.inc(level === 0 ? 'tasks' : 'subtasks', rows.length);
      rep.inc('checklists', checklists.length);
      await rep.step(saved / Math.max(1, all.length));
    }
  }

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
  if (deps.size) {
    const known = syncing
      ? new Set(
          (await prisma.taskDependency.findMany({ where: { task: { workspaceId: ws.id } }, select: { taskId: true, dependsOnId: true } })).flatMap((d) => [
            `${d.taskId}|${d.dependsOnId}`,
            `${d.dependsOnId}|${d.taskId}`,
          ]),
        )
      : new Set<string>();
    const fresh = [...deps.values()].filter((d) => !known.has(`${d.taskId}|${d.dependsOnId}`));
    if (fresh.length) await prisma.taskDependency.createMany({ data: fresh, skipDuplicates: true });
    rep.inc('dependencies', fresh.length);
  }
  rep.info(
    syncing
      ? `${rep.stats.tasks ?? 0} new tasks, ${rep.stats.subtasks ?? 0} new subtasks, ${rep.stats.tasksUpdated ?? 0} existing tasks updated`
      : `${rep.stats.tasks ?? 0} tasks and ${rep.stats.subtasks ?? 0} subtasks saved`,
  );

  // Verify: compare what ClickUp returned with what is now stored, List by List.
  const stored = new Map(
    (
      await prisma.task.findMany({
        where: { workspaceId: ws.id, externalId: { not: null } },
        select: { externalId: true, parentId: true, dueDate: true, status: { select: { type: true } } },
      })
    ).map((r) => [r.externalId!, r]),
  );
  const report: ReportRow[] = lists.map((l) => {
    const mine = all.filter((t) => homeList.get(t.id) === l);
    const rw = mine.map((t) => stored.get(String(t.id))).filter((r): r is NonNullable<typeof r> => !!r);
    return {
      listId: l.id,
      path: l.path,
      clickup: {
        tasks: mine.length,
        closed: mine.filter(isClosedCu).length,
        subtasks: mine.filter((t) => t.parent).length,
        due: mine.filter((t) => msToDate(t.due_date)).length,
      },
      renwu: {
        tasks: rw.length,
        closed: rw.filter((r) => r.status.type === 'closed' || r.status.type === 'done').length,
        subtasks: rw.filter((r) => r.parentId).length,
        due: rw.filter((r) => r.dueDate).length,
      },
    };
  });
  await prisma.importJob.update({ where: { id: jobId }, data: { report: JSON.stringify(report) } });
  const off = report.filter((r) => JSON.stringify(r.clickup) !== JSON.stringify(r.renwu));
  for (const r of off.slice(0, 20))
    rep.warn(`"${r.path}": ClickUp ${r.clickup.tasks} tasks / ${r.clickup.due} due dates — Renwu ${r.renwu.tasks} / ${r.renwu.due}`);
  if (!off.length) rep.info(`Verified: all ${all.length} ClickUp tasks are in Renwu with their status, parent and due date`);

  /* ---------- 7. Comments ---------- */
  if (options.comments) {
    await rep.startPhase('Copying comments', 48, 70);
    let processed = 0;
    // Sync: comments already in Renwu are recognised by ClickUp id, or by task + timestamp.
    const seenComments = new Map<string, string>();
    const replyCounts = new Map<string, number>();
    if (syncing) {
      for (const c of await prisma.comment.findMany({
        where: { task: { workspaceId: ws.id } },
        select: { id: true, taskId: true, parentId: true, createdAt: true, externalId: true },
      })) {
        if (c.externalId) seenComments.set(`x:${c.externalId}`, c.id);
        seenComments.set(`${c.taskId}|${c.parentId ? 'r' : 'c'}|${c.createdAt.getTime()}`, c.id);
        if (c.parentId) replyCounts.set(c.parentId, (replyCounts.get(c.parentId) ?? 0) + 1);
      }
    }
    const knownComment = (c: any, taskId: string, reply: boolean) =>
      seenComments.get(`x:${c.id}`) ?? seenComments.get(`${taskId}|${reply ? 'r' : 'c'}|${msToDate(c.date)?.getTime()}`);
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
            externalId: c.id ? String(c.id) : null,
          };
        };
        const roots = [];
        const replies = [];
        for (const c of comments) {
          const already = knownComment(c, taskId, false);
          let rootId = already;
          if (!rootId) {
            const row = await toRow(c, null);
            roots.push(row);
            rootId = row.id;
          }
          if (Number(c.reply_count) > 0 && (!already || (replyCounts.get(already) ?? 0) < Number(c.reply_count))) {
            try {
              const res = await cu.get(`/api/v2/comment/${c.id}/reply`);
              for (const r of res?.comments ?? []) if (!knownComment(r, taskId, true)) replies.push(await toRow(r, rootId));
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
    const seenFiles = new Set<string>();
    if (syncing) {
      for (const a of await prisma.attachment.findMany({ where: { task: { workspaceId: ws.id } }, select: { taskId: true, name: true, externalId: true } })) {
        if (a.externalId) seenFiles.add(`x:${a.externalId}`);
        seenFiles.add(`${a.taskId}|${a.name}`);
      }
    }
    await pool(all, 3, async (t) => {
      try {
        const full = await cu.get(`/api/v2/task/${t.id}`);
        const rows = [];
        for (const a of full?.attachments ?? []) {
          if (a?.deleted || a?.is_folder) continue;
          const url = String(a.url_w_host || a.url || '');
          if (!url) continue;
          const name = String(a.title || `attachment${a.extension ? '.' + a.extension : ''}`).slice(0, 255);
          if (seenFiles.has(`x:${a.id}`) || seenFiles.has(`${idMap.get(t.id)}|${name}`)) continue;
          const base = {
            id: randomUUID(),
            externalId: a.id ? String(a.id) : null,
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
      const knownTime = new Set<string>();
      if (syncing) {
        for (const e of await prisma.timeEntry.findMany({ where: { task: { workspaceId: ws.id } }, select: { taskId: true, startedAt: true, externalId: true } })) {
          if (e.externalId) knownTime.add(`x:${e.externalId}`);
          knownTime.add(`${e.taskId}|${e.startedAt.getTime()}`);
        }
      }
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
          if (knownTime.has(`x:${e.id}`) || knownTime.has(`${taskId}|${startedAt.getTime()}`)) continue;
          rows.push({
            id: randomUUID(),
            externalId: String(e.id),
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
      const exDocs = syncing
        ? await prisma.doc.findMany({ where: { workspaceId: ws.id }, select: { id: true, title: true, parentId: true, externalId: true, content: true } })
        : [];
      const findDoc = (extId: string, title: string, parentId: string | null) =>
        exDocs.find((x) => x.externalId === extId) ??
        exDocs.find((x) => !x.externalId && !claimed.has(x.id) && x.parentId === parentId && x.title === title);
      for (const [i, d] of docs.entries()) {
        try {
          const res = await cu.get(`/api/v3/workspaces/${teamId}/docs/${d.id}/pages`, { max_page_depth: -1, content_format: 'text/md' });
          const pages: any[] = (Array.isArray(res) ? res : (res?.pages ?? [])).filter((p: any) => !p.deleted);
          const creatorId = await userOr({ id: d.creator });
          const spaceId = String(d.parent?.type) === '4' ? (spaceMap.get(String(d.parent?.id)) ?? null) : null;
          const single = pages.length === 1;
          const created = msToDate(d.date_created) ?? now;
          const docTitle = String(d.name || 'Untitled').slice(0, 300);
          const foundDoc = findDoc(String(d.id), docTitle, null);
          const rootId = foundDoc?.id ?? randomUUID();
          if (foundDoc) {
            claimed.add(foundDoc.id);
            const content = single ? mdToHtml(pages[0].content) : '';
            await prisma.doc.update({ where: { id: rootId }, data: { externalId: String(d.id), ...(isBlankHtml(foundDoc.content) && content ? { content } : {}) } });
          } else await prisma.doc.create({
            data: {
              externalId: String(d.id),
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
          if (!foundDoc) rep.inc('docs');
          const addPages = async (list: any[], parentId: string) => {
            for (const [pi, p] of list.entries()) {
              if (p.deleted) continue;
              const pageTitle = String(p.name || 'Untitled page').slice(0, 300);
              const foundPage = findDoc(String(p.id), pageTitle, parentId);
              if (foundPage) {
                claimed.add(foundPage.id);
                const content = mdToHtml(p.content);
                await prisma.doc.update({ where: { id: foundPage.id }, data: { externalId: String(p.id), ...(isBlankHtml(foundPage.content) && content ? { content } : {}) } });
                if (Array.isArray(p.pages) && p.pages.length) await addPages(p.pages, foundPage.id);
                continue;
              }
              const id = randomUUID();
              const pc = msToDate(p.date_created) ?? created;
              await prisma.doc.create({
                data: {
                  externalId: p.id ? String(p.id) : null,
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
      const exGoals = syncing ? await prisma.goal.findMany({ where: { workspaceId: ws.id }, select: { id: true, name: true, externalId: true } }) : [];
      for (const g of goals.values()) {
        try {
          const full = (await cu.get(`/api/v2/goal/${g.id}`))?.goal ?? g;
          const foundGoal = claim(exGoals, String(g.id), String(full.name || 'Goal').slice(0, 200), claimed);
          const goalId = foundGoal?.id ?? randomUUID();
          const exTargets = foundGoal ? await prisma.goalTarget.findMany({ where: { goalId }, select: { id: true, name: true, externalId: true } }) : [];
          if (foundGoal) await prisma.goal.update({ where: { id: goalId }, data: { externalId: String(g.id) } });
          else await prisma.goal.create({
            data: {
              externalId: String(g.id),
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
          if (!foundGoal) rep.inc('goals');
          const targets = [];
          for (const [ki, k] of (Array.isArray(full.key_results) ? full.key_results : []).entries()) {
            if (!k || typeof k !== 'object') continue;
            const kind = String(k.type ?? 'number');
            const listId = (k.list_ids ?? []).map((x: any) => listByCu.get(String(x))?.id).find(Boolean) ?? null;
            const type = kind === 'boolean' ? 'boolean' : kind === 'currency' ? 'currency' : listId && kind === 'automatic' ? 'task' : 'number';
            if (claim(exTargets, String(k.id ?? ''), String(k.name || 'Target').slice(0, 200), claimed)) continue;
            targets.push({
              externalId: k.id ? String(k.id) : null,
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
      const exChannels = syncing ? await prisma.chatChannel.findMany({ where: { workspaceId: ws.id }, select: { id: true, name: true, externalId: true } }) : [];
      for (const x of exChannels) usedChannelNames.add(x.name);
      for (const [ci, c] of publicChannels.entries()) {
        const baseName = String(c.name || 'channel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'channel';
        const foundChannel = claim(exChannels, String(c.id), baseName, claimed);
        const channelId = foundChannel?.id ?? randomUUID();
        const knownMsgs = new Set<string>();
        if (foundChannel) {
          await prisma.chatChannel.update({ where: { id: channelId }, data: { externalId: String(c.id) } });
          for (const m of await prisma.chatMessage.findMany({ where: { channelId }, select: { createdAt: true, externalId: true } })) {
            if (m.externalId) knownMsgs.add(`x:${m.externalId}`);
            knownMsgs.add(String(m.createdAt.getTime()));
          }
        } else {
          let name = baseName;
          while (usedChannelNames.has(name)) name += '-2';
          usedChannelNames.add(name);
          await prisma.chatChannel.create({
            data: {
              id: channelId,
              externalId: String(c.id),
              workspaceId: ws.id,
              name,
              description: stripMarkdown(c.description ?? c.topic, 300),
              createdAt: msToDate(c.created_at) ?? now,
            },
          });
          rep.inc('channels');
        }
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
          if (knownMsgs.has(`x:${m.id}`) || knownMsgs.has(String(createdAt.getTime()))) continue;
          rows.push({
            id: randomUUID(),
            externalId: m.id ? String(m.id) : null,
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
  if (!usedChannelNames.has('general') && !(await prisma.chatChannel.findFirst({ where: { workspaceId: ws.id, name: 'general' } }))) {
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

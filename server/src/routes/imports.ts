import { Router } from 'express';
import { z } from 'zod';
import type { ImportJob } from '@prisma/client';
import { prisma, badRequest, notFound, parseJSON } from '../lib/core.js';
import { encryptSecret } from '../lib/secrets.js';
import { ClickUpClient, ClickUpError } from '../importers/clickup/client.js';
import { DEFAULT_OPTIONS, formerMembersOf, isImportRunning, startImport } from '../importers/clickup/run.js';

const router = Router();

const tokenSchema = z.string().trim().min(10, 'Paste your ClickUp personal API token').max(200);

export function serializeJob(j: ImportJob) {
  const { tokenEnc: _secret, ...rest } = j;
  return {
    ...rest,
    stats: parseJSON<Record<string, number>>(j.stats, {}),
    log: parseJSON<{ t: string; level: string; msg: string }[]>(j.log, []),
    options: parseJSON<Record<string, unknown>>(j.options, {}),
    report: parseJSON<unknown[]>(j.report, []),
  };
}

/** Workspaces this user administers that came from a given ClickUp Workspace (sync targets). */
async function syncTargets(userId: string, teamId: string) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId, role: { in: ['owner', 'admin'] }, workspace: { importedFrom: `clickup:${teamId}` } },
    select: { workspace: { select: { id: true, name: true } } },
  });
  return rows.map((r) => r.workspace);
}

function friendly(e: unknown): never {
  if (e instanceof ClickUpError) {
    if (e.status === 401 || e.status === 400 || e.status === 403)
      throw badRequest('ClickUp rejected this token. Copy the full personal token (it starts with "pk_") from ClickUp → Settings → Apps.');
    throw badRequest(`ClickUp error: ${e.message}`);
  }
  throw badRequest(`Could not reach ClickUp: ${e instanceof Error ? e.message : String(e)}`);
}

/** Validate a token and list the ClickUp Workspaces it can read. The token is not stored. */
router.post('/imports/clickup/connect', async (req, res) => {
  const token = tokenSchema.parse(req.body?.token);
  const cu = new ClickUpClient({ token });
  try {
    const [me, teams] = await Promise.all([cu.get('/api/v2/user'), cu.get('/api/v2/team')]);
    const list = [];
    for (const t of teams?.teams ?? []) {
      list.push({
        id: String(t.id),
        name: t.name,
        color: t.color ?? null,
        avatar: t.avatar ?? null,
        members: Array.isArray(t.members) ? t.members.length : 0,
        // Renwu workspaces previously imported from this ClickUp Workspace — can be synced again,
        // with the members who are no longer in ClickUp (offered for removal).
        imported: await Promise.all(
          (await syncTargets(req.userId, String(t.id))).map(async (w) => ({ ...w, former: await formerMembersOf(w.id, t, req.userId) })),
        ),
      });
    }
    res.json({ user: { username: me?.user?.username ?? null, email: me?.user?.email ?? null }, teams: list });
  } catch (e) {
    friendly(e);
  }
});

router.post('/imports/clickup', async (req, res) => {
  const body = z
    .object({
      token: tokenSchema,
      teamId: z.string().min(1),
      options: z
        .object({
          archived: z.boolean(),
          comments: z.boolean(),
          attachments: z.boolean(),
          timeEntries: z.boolean(),
          docs: z.boolean(),
          goals: z.boolean(),
          chat: z.boolean(),
          overwrite: z.boolean(),
        })
        .partial()
        .default({}),
      /** Sync into this existing (previously imported) workspace instead of creating a new one. */
      syncWorkspaceId: z.string().optional(),
      /** Sync only: members to remove because they are no longer in the ClickUp Workspace. */
      removeMemberIds: z.array(z.string()).max(1000).default([]),
    })
    .parse(req.body);
  const active = await prisma.importJob.findFirst({ where: { userId: req.userId, status: { in: ['pending', 'running'] } } });
  if (active) throw badRequest('An import is already running. Wait for it to finish or cancel it first.');

  let team: any;
  try {
    const teams = await new ClickUpClient({ token: body.token }).get('/api/v2/team');
    team = (teams?.teams ?? []).find((t: any) => String(t.id) === body.teamId);
  } catch (e) {
    friendly(e);
  }
  if (!team) throw badRequest('That ClickUp Workspace is not accessible with this token.');
  if (body.syncWorkspaceId && !(await syncTargets(req.userId, String(team.id))).some((w) => w.id === body.syncWorkspaceId))
    throw badRequest('You can only sync into a workspace you administer that was imported from this ClickUp Workspace.');

  const job = await prisma.importJob.create({
    data: {
      userId: req.userId,
      source: 'clickup',
      externalId: String(team.id),
      externalName: String(team.name),
      mode: body.syncWorkspaceId ? 'sync' : 'new',
      workspaceId: body.syncWorkspaceId ?? null,
      options: JSON.stringify({
        ...DEFAULT_OPTIONS,
        ...body.options,
        overwrite: !!body.syncWorkspaceId && !!body.options.overwrite,
        removeMemberIds: body.syncWorkspaceId ? body.removeMemberIds : [],
      }),
      tokenEnc: encryptSecret(body.token),
      phase: 'Queued',
    },
  });
  startImport(job.id);
  res.json(serializeJob(job));
});

router.get('/imports', async (req, res) => {
  const jobs = await prisma.importJob.findMany({ where: { userId: req.userId }, orderBy: { createdAt: 'desc' }, take: 20 });
  res.json(jobs.map(serializeJob));
});

router.get('/imports/:id', async (req, res) => {
  const job = await prisma.importJob.findUnique({ where: { id: req.params.id } });
  if (!job || job.userId !== req.userId) throw notFound('Import');
  res.json(serializeJob(job));
});

router.post('/imports/:id/cancel', async (req, res) => {
  const job = await prisma.importJob.findUnique({ where: { id: req.params.id } });
  if (!job || job.userId !== req.userId) throw notFound('Import');
  if (!['pending', 'running'].includes(job.status)) throw badRequest('This import has already finished');
  // The runner notices within a few seconds; if nothing is running (e.g. after a restart) close it now.
  const data = isImportRunning(job.id)
    ? { status: 'cancelled' }
    : { status: 'cancelled', tokenEnc: null, finishedAt: new Date() };
  res.json(serializeJob(await prisma.importJob.update({ where: { id: job.id }, data })));
});

/** Called at boot: jobs that were running when the process stopped can't resume. */
export async function failInterruptedImports() {
  const { count } = await prisma.importJob.updateMany({
    where: { status: { in: ['pending', 'running'] } },
    data: {
      status: 'failed',
      error: 'Interrupted by a server restart. Run it again — choose "Sync" to continue in the same workspace without duplicates.',
      tokenEnc: null,
      finishedAt: new Date(),
    },
  });
  if (count) console.log(`[import] marked ${count} interrupted import(s) as failed`);
}

export default router;

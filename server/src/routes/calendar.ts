/*
 * Calendar sync: a secret iCal (.ics) URL per person and workspace that Google Calendar, Outlook or
 * Apple Calendar subscribe to. Tasks with dates become events: all-day on their dates, or timed
 * when a time was set. Visibility is checked on every fetch, so leaving a workspace (or losing access
 * to a private Space) removes the events on the next refresh.
 */
import { Router } from 'express';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import { prisma, notFound, appUrl } from '../lib/core.js';
import { requireMember, listScope } from '../lib/access.js';

const router = Router();
export const publicCalendar = Router();

const feedUrl = (token: string) => `${appUrl()}/api/public/calendar/${token}.ics`;

router.get('/calendar-feed', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  const f = await prisma.calendarFeed.findUnique({ where: { userId_workspaceId: { userId: req.userId, workspaceId } } });
  res.json(f ? { url: feedUrl(f.token), scope: f.scope } : null);
});

/** Create the link, change what it includes, or (regenerate) replace it with a new secret URL. */
router.post('/calendar-feed', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), scope: z.enum(['mine', 'all']).default('mine'), regenerate: z.boolean().optional() }).parse(req.body);
  await requireMember(req.userId, body.workspaceId);
  const key = { userId_workspaceId: { userId: req.userId, workspaceId: body.workspaceId } };
  const existing = await prisma.calendarFeed.findUnique({ where: key });
  const token = !existing || body.regenerate ? randomBytes(24).toString('base64url') : existing.token;
  const f = await prisma.calendarFeed.upsert({
    where: key,
    create: { userId: req.userId, workspaceId: body.workspaceId, token, scope: body.scope },
    update: { token, scope: body.scope },
  });
  res.json({ url: feedUrl(f.token), scope: f.scope });
});

router.delete('/calendar-feed', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await prisma.calendarFeed.deleteMany({ where: { userId: req.userId, workspaceId } });
  res.json({ ok: true });
});

/* ----------------------------- iCal output ----------------------------- */

const TZ = process.env.APP_TZ || process.env.SEED_TZ || 'UTC';

/** RFC 5545 text escaping. */
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold lines longer than 75 octets (continuation lines start with a space). */
function fold(line: string) {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** The calendar day a timestamp falls on in the team's time zone (YYYYMMDD). */
function localDay(d: Date) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return p.replace(/-/g, '');
}
function nextDay(day: string) {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8) + 1));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

publicCalendar.get('/calendar/:file', async (req, res) => {
  const token = req.params.file.replace(/\.ics$/i, '');
  const feed = await prisma.calendarFeed.findUnique({ where: { token }, include: { workspace: { select: { name: true, prefix: true } } } });
  if (!feed) throw notFound('Calendar');
  let role: string;
  try {
    role = (await requireMember(feed.userId, feed.workspaceId)).role;
  } catch {
    throw notFound('Calendar');
  }
  const since = new Date(Date.now() - 60 * 86400000);
  const tasks = await prisma.task.findMany({
    where: {
      workspaceId: feed.workspaceId,
      archived: false,
      OR: [{ dueDate: { not: null } }, { startDate: { not: null } }],
      AND: [{ OR: [{ closedAt: null }, { closedAt: { gte: since } }] }],
      list: { archived: false, space: { archived: false }, ...(await listScope(feed.userId, feed.workspaceId, role)) },
      ...(feed.scope === 'mine' ? { assignees: { some: { userId: feed.userId } } } : {}),
    },
    include: { status: true, list: { select: { name: true } } },
    orderBy: { dueDate: 'asc' },
    take: 3000,
  });
  const now = utc(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Renwu//Tasks//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(`Renwu · ${feed.workspace.name}${feed.scope === 'mine' ? ' (my tasks)' : ''}`)}`,
    `X-WR-TIMEZONE:${TZ}`,
    'X-PUBLISHED-TTL:PT1H',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];
  for (const t of tasks) {
    const done = t.status.type === 'done' || t.status.type === 'closed';
    const due = t.dueDate ?? t.startDate!;
    const start = t.startDate ?? due;
    lines.push('BEGIN:VEVENT', `UID:${t.id}@renwu`, `DTSTAMP:${now}`, `LAST-MODIFIED:${utc(t.updatedAt)}`);
    if (t.dueDate && t.dueDateTime && (!t.startDate || !t.startDateTime)) {
      // A deadline with a time: a 30-minute slot ending at it.
      lines.push(`DTSTART:${utc(new Date(due.getTime() - 30 * 60000))}`, `DTEND:${utc(due)}`);
    } else if (t.startDate && t.startDateTime && t.dueDate && t.dueDateTime && due > start) {
      lines.push(`DTSTART:${utc(start)}`, `DTEND:${utc(due)}`);
    } else {
      const first = localDay(start <= due ? start : due);
      const last = localDay(due >= start ? due : start);
      lines.push(`DTSTART;VALUE=DATE:${first}`, `DTEND;VALUE=DATE:${nextDay(last)}`);
    }
    const url = `${appUrl()}/t/${t.id}`;
    lines.push(
      `SUMMARY:${esc(`${done ? '✓ ' : ''}${t.name}`)}`,
      `DESCRIPTION:${esc(`${feed.workspace.prefix}-${t.seq} · ${t.list.name} · ${t.status.name}\n${url}`)}`,
      `URL:${url}`,
      `CATEGORIES:${esc(t.list.name)}`,
      'STATUS:CONFIRMED',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  res.setHeader('content-type', 'text/calendar; charset=utf-8');
  res.setHeader('cache-control', 'private, max-age=300');
  res.send(lines.map(fold).join('\r\n') + '\r\n');
});

export default router;

/* Account & integrations: notification settings, avatar, 2FA, API tokens, webhooks, reminders, notepad. */
import { Router } from 'express';
import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'path';
import QRCode from 'qrcode';
import { z } from 'zod';
import { prisma, badRequest, notFound, forbidden, parseJSON, userSelect, toDate, HttpError } from '../lib/core.js';
import { authorize, isAdminRole, requireMember } from '../lib/access.js';
import { decryptSecret, encryptSecret } from '../lib/secrets.js';
import { generateSecret, otpauthUrl, verifyTotp } from '../lib/totp.js';
import { WEBHOOK_EVENTS, assertPublicUrl, deliver, mailEnabled } from '../lib/outbound.js';
import { checkPushEndpoint, pushToUser, vapidKeys } from '../lib/push.js';
import { UPLOAD_DIR } from '../lib/uploads.js';
import { invalidate } from '../lib/realtime.js';

const router = Router();

router.get('/config', (_req, res) => res.json({ email: mailEnabled() }));

/* ----------------------------- Notification settings ----------------------------- */

export const NOTIFICATION_TYPES = ['assigned', 'status', 'priority', 'due_date', 'comment', 'mention', 'due_soon', 'overdue', 'chat_mention', 'dm', 'chat_reply', 'doc_comment', 'automation', 'form', 'reminder', 'comment_assigned', 'comment_resolved'] as const;

router.get('/me/notifications', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId }, select: { notifyPrefs: true } });
  res.json({ ...{ muted: [], email: false, push: true }, ...parseJSON(u.notifyPrefs, {}), emailAvailable: mailEnabled() });
});

router.put('/me/notifications', async (req, res) => {
  const body = z.object({ muted: z.array(z.enum(NOTIFICATION_TYPES)).default([]), email: z.boolean().default(false), push: z.boolean().default(true) }).parse(req.body);
  await prisma.user.update({ where: { id: req.userId }, data: { notifyPrefs: JSON.stringify(body) } });
  res.json(body);
});

/* ----------------------------- Avatar ----------------------------- */

const avatarUpload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `avatar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${path.extname(f.originalname).slice(0, 8)}`) }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_r, f, cb) => cb(null, /^image\/(png|jpe?g|gif|webp)$/.test(f.mimetype)),
});

router.post('/me/avatar', avatarUpload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Upload a PNG, JPG, GIF or WebP image (max 5 MB)');
  const user = await prisma.user.update({ where: { id: req.userId }, data: { avatarUrl: `/uploads/${req.file.filename}` }, select: { ...userSelect, theme: true } });
  const ws = await prisma.workspaceMember.findMany({ where: { userId: req.userId }, select: { workspaceId: true } });
  for (const w of ws) invalidate(w.workspaceId, [['bootstrap', w.workspaceId]]);
  res.json(user);
});

router.delete('/me/avatar', async (req, res) => {
  const user = await prisma.user.update({ where: { id: req.userId }, data: { avatarUrl: null }, select: { ...userSelect, theme: true } });
  res.json(user);
});

/* ----------------------------- Two-factor authentication ----------------------------- */

router.get('/me/2fa', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId }, select: { totpEnabled: true, recoveryCodes: true } });
  res.json({ enabled: u.totpEnabled, recoveryCodesLeft: parseJSON<string[]>(u.recoveryCodes, []).length });
});

router.post('/me/2fa/setup', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (u.totpEnabled) throw badRequest('Two-factor authentication is already on');
  const secret = generateSecret();
  await prisma.user.update({ where: { id: u.id }, data: { totpSecret: encryptSecret(secret) } });
  const url = otpauthUrl(secret, u.email);
  res.json({ secret, otpauth: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
});

const newRecoveryCodes = () => Array.from({ length: 8 }, () => randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));

router.post('/me/2fa/enable', async (req, res) => {
  const { code } = z.object({ code: z.string() }).parse(req.body);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!u.totpSecret) throw badRequest('Start the setup first');
  if (!verifyTotp(decryptSecret(u.totpSecret), code)) throw badRequest('That code is not valid — check the time on your phone and try again');
  const codes = newRecoveryCodes();
  await prisma.user.update({
    where: { id: u.id },
    data: { totpEnabled: true, recoveryCodes: JSON.stringify(await Promise.all(codes.map((c) => bcrypt.hash(c, 8)))) },
  });
  res.json({ enabled: true, recoveryCodes: codes });
});

router.post('/me/2fa/disable', async (req, res) => {
  const { password } = z.object({ password: z.string() }).parse(req.body);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await bcrypt.compare(password, u.passwordHash))) throw new HttpError(401, 'Incorrect password');
  await prisma.user.update({ where: { id: u.id }, data: { totpEnabled: false, totpSecret: null, recoveryCodes: '[]' } });
  res.json({ enabled: false });
});

/** Check a 6-digit code or a one-time recovery code (consumed on use). */
export async function checkSecondFactor(userId: string, code: string) {
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u?.totpEnabled || !u.totpSecret) return false;
  if (verifyTotp(decryptSecret(u.totpSecret), code)) return true;
  const hashes = parseJSON<string[]>(u.recoveryCodes, []);
  const clean = code.trim().toLowerCase();
  for (const [i, h] of hashes.entries()) {
    if (await bcrypt.compare(clean, h)) {
      hashes.splice(i, 1);
      await prisma.user.update({ where: { id: u.id }, data: { recoveryCodes: JSON.stringify(hashes) } });
      return true;
    }
  }
  return false;
}

/* ----------------------------- API tokens ----------------------------- */

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

router.get('/me/tokens', async (req, res) => {
  res.json(await prisma.apiToken.findMany({ where: { userId: req.userId }, select: { id: true, name: true, prefix: true, lastUsedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } }));
});

router.post('/me/tokens', async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
  if ((await prisma.apiToken.count({ where: { userId: req.userId } })) >= 20) throw badRequest('You can have up to 20 tokens');
  const token = `rw_${randomBytes(24).toString('base64url')}`;
  const row = await prisma.apiToken.create({ data: { userId: req.userId, name, prefix: token.slice(0, 9), tokenHash: hashToken(token) } });
  res.json({ id: row.id, name, prefix: row.prefix, token }); // the only time the token is shown
});

router.delete('/me/tokens/:id', async (req, res) => {
  const t = await prisma.apiToken.findUnique({ where: { id: req.params.id } });
  if (!t || t.userId !== req.userId) throw notFound('Token');
  await prisma.apiToken.delete({ where: { id: t.id } });
  res.json({ ok: true });
});

/* ----------------------------- Webhooks ----------------------------- */

const hookOut = (h: { secret: string; events: string; [k: string]: unknown }) => ({ ...h, secret: undefined, events: parseJSON<string[]>(h.events, []) });

async function adminOf(userId: string, workspaceId: string) {
  const m = await requireMember(userId, workspaceId);
  if (!isAdminRole(m.role)) throw forbidden('Only admins can manage webhooks');
}

router.get('/webhooks', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await adminOf(req.userId, workspaceId);
  res.json((await prisma.webhook.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' } })).map(hookOut));
});

router.post('/webhooks', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), url: z.string().max(2000), events: z.array(z.enum(WEBHOOK_EVENTS)).default([]) }).parse(req.body);
  await adminOf(req.userId, body.workspaceId);
  try {
    await assertPublicUrl(body.url);
  } catch (e) {
    throw badRequest(e instanceof Error ? e.message : 'Invalid URL');
  }
  const secret = `whsec_${randomBytes(24).toString('base64url')}`;
  const h = await prisma.webhook.create({ data: { workspaceId: body.workspaceId, url: body.url, events: JSON.stringify(body.events), secret, creatorId: req.userId } });
  res.json({ ...hookOut(h), secret }); // shown once so receivers can verify signatures
});

router.patch('/webhooks/:id', async (req, res) => {
  const h = await prisma.webhook.findUnique({ where: { id: req.params.id } });
  if (!h) throw notFound('Webhook');
  await adminOf(req.userId, h.workspaceId);
  const body = z.object({ active: z.boolean().optional(), events: z.array(z.enum(WEBHOOK_EVENTS)).optional(), url: z.string().max(2000).optional() }).parse(req.body);
  if (body.url) {
    try {
      await assertPublicUrl(body.url);
    } catch (e) {
      throw badRequest(e instanceof Error ? e.message : 'Invalid URL');
    }
  }
  const updated = await prisma.webhook.update({ where: { id: h.id }, data: { ...body, events: body.events ? JSON.stringify(body.events) : undefined, ...(body.active ? { failures: 0 } : {}) } });
  res.json(hookOut(updated));
});

router.delete('/webhooks/:id', async (req, res) => {
  const h = await prisma.webhook.findUnique({ where: { id: req.params.id } });
  if (!h) throw notFound('Webhook');
  await adminOf(req.userId, h.workspaceId);
  await prisma.webhook.delete({ where: { id: h.id } });
  res.json({ ok: true });
});

router.post('/webhooks/:id/test', async (req, res) => {
  const h = await prisma.webhook.findUnique({ where: { id: req.params.id } });
  if (!h) throw notFound('Webhook');
  await adminOf(req.userId, h.workspaceId);
  res.json(await deliver(h, 'ping', { message: 'Hello from Renwu' }));
});

/* ----------------------------- Reminders ----------------------------- */

router.get('/reminders', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  const rows = await prisma.reminder.findMany({ where: { workspaceId, userId: req.userId }, orderBy: [{ done: 'asc' }, { remindAt: 'asc' }], take: 200 });
  const tasks = await prisma.task.findMany({ where: { id: { in: rows.map((r) => r.taskId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
  res.json(rows.map((r) => ({ ...r, task: tasks.find((t) => t.id === r.taskId) ?? null })));
});

router.post('/reminders', async (req, res) => {
  const body = z.object({ workspaceId: z.string(), text: z.string().trim().min(1).max(500), remindAt: z.string(), taskId: z.string().nullable().optional() }).parse(req.body);
  await requireMember(req.userId, body.workspaceId);
  if (body.taskId && (await authorize(req.userId, 'task', body.taskId)) !== body.workspaceId) throw badRequest('Invalid task');
  const at = toDate(body.remindAt);
  if (!at) throw badRequest('Choose when to be reminded');
  const r = await prisma.reminder.create({ data: { workspaceId: body.workspaceId, userId: req.userId, text: body.text, remindAt: at, taskId: body.taskId ?? null } });
  res.json(r);
});

router.patch('/reminders/:id', async (req, res) => {
  const r = await prisma.reminder.findUnique({ where: { id: req.params.id } });
  if (!r || r.userId !== req.userId) throw notFound('Reminder');
  const body = z.object({ text: z.string().trim().min(1).max(500).optional(), remindAt: z.string().optional(), done: z.boolean().optional() }).parse(req.body);
  const at = body.remindAt ? toDate(body.remindAt) : undefined;
  res.json(await prisma.reminder.update({ where: { id: r.id }, data: { text: body.text, done: body.done, ...(at ? { remindAt: at, notified: at <= new Date() ? r.notified : false } : {}) } }));
});

router.delete('/reminders/:id', async (req, res) => {
  const r = await prisma.reminder.findUnique({ where: { id: req.params.id } });
  if (!r || r.userId !== req.userId) throw notFound('Reminder');
  await prisma.reminder.delete({ where: { id: r.id } });
  res.json({ ok: true });
});

/* ----------------------------- Notepad ----------------------------- */

router.get('/notepad', async (req, res) => {
  const workspaceId = String(req.query.workspaceId || '');
  await requireMember(req.userId, workspaceId);
  const n = await prisma.notepad.findUnique({ where: { userId_workspaceId: { userId: req.userId, workspaceId } } });
  res.json({ content: n?.content ?? '', updatedAt: n?.updatedAt ?? null });
});

router.put('/notepad', async (req, res) => {
  const { workspaceId, content } = z.object({ workspaceId: z.string(), content: z.string().max(500_000) }).parse(req.body);
  await requireMember(req.userId, workspaceId);
  const n = await prisma.notepad.upsert({
    where: { userId_workspaceId: { userId: req.userId, workspaceId } },
    create: { userId: req.userId, workspaceId, content },
    update: { content },
  });
  res.json({ content: n.content, updatedAt: n.updatedAt });
});

/* ----------------------------- Browser push ----------------------------- */

router.get('/push/key', async (_req, res) => {
  res.json({ publicKey: (await vapidKeys()).publicKey });
});

router.post('/push/subscribe', async (req, res) => {
  const body = z
    .object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }) })
    .parse(req.body);
  if (!checkPushEndpoint(body.endpoint)) throw badRequest('This browser’s push service is not supported');
  const ua = String(req.header('user-agent') || '').slice(0, 200) || null;
  await prisma.pushSubscription.upsert({
    where: { endpoint: body.endpoint },
    create: { userId: req.userId, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua },
    // A device that was signed in as someone else now belongs to the current person.
    update: { userId: req.userId, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: ua },
  });
  res.json({ ok: true, devices: await prisma.pushSubscription.count({ where: { userId: req.userId } }) });
});

router.post('/push/unsubscribe', async (req, res) => {
  const { endpoint } = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.userId } });
  res.json({ ok: true });
});

router.get('/push/devices', async (req, res) => {
  res.json({ devices: await prisma.pushSubscription.count({ where: { userId: req.userId } }) });
});

router.post('/push/test', async (req, res) => {
  const sent = await pushToUser(req.userId, { title: 'Renwu', body: 'Browser notifications are on. You’ll see updates here even when Renwu is closed.', url: '/inbox', tag: 'test' });
  res.json({ sent });
});

export default router;

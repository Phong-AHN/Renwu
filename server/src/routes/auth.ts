import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma, signToken, sign2faTicket, verify2faTicket, userSelect, requireAuth, HttpError, badRequest } from '../lib/core.js';
import { checkSecondFactor } from './account.js';
import { createWorkspaceWithDefaults } from './workspaces.js';

const router = Router();

const AVATAR_COLORS = ['#7B68EE', '#FF5C93', '#0AB4FF', '#00B884', '#FFA12F', '#E44C4C', '#9B59B6', '#1ABC9C'];

router.post('/register', async (req, res) => {
  const body = z
    .object({
      name: z.string().trim().min(1, 'Name is required'),
      email: z.string().trim().toLowerCase().email('Invalid email'),
      password: z.string().min(6, 'Password must be at least 6 characters'),
      workspaceName: z.string().trim().optional(),
    })
    .parse(req.body);
  const exists = await prisma.user.findUnique({ where: { email: body.email } });
  if (exists) throw badRequest('An account with this email already exists');
  const user = await prisma.user.create({
    data: {
      name: body.name,
      email: body.email,
      passwordHash: await bcrypt.hash(body.password, 10),
      color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
    },
    select: { ...userSelect, theme: true },
  });
  await createWorkspaceWithDefaults(user.id, body.workspaceName || `${body.name.split(' ')[0]}'s Workspace`);
  res.json({ token: signToken(user.id), user });
});

router.post('/login', async (req, res) => {
  const body = z.object({ email: z.string().trim().toLowerCase(), password: z.string() }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
    throw new HttpError(401, 'Incorrect email or password');
  }
  // With 2FA on, the password alone only earns a short-lived ticket for the code step.
  if (user.totpEnabled) return res.json({ twoFactor: true, ticket: sign2faTicket(user.id) });
  res.json(await completeLogin(user.id));
});

async function completeLogin(userId: string) {
  // First sign-in claims a placeholder account (created by an invite or an import).
  await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date(), placeholderOf: null } });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { ...userSelect, theme: true, createdAt: true } });
  return { token: signToken(userId), user };
}

const attempts = new Map<string, { n: number; at: number }>();
router.post('/2fa/verify', async (req, res) => {
  const body = z.object({ ticket: z.string(), code: z.string().min(6).max(20) }).parse(req.body);
  const userId = verify2faTicket(body.ticket);
  if (!userId) throw new HttpError(401, 'Your sign-in expired — enter your password again');
  const a = attempts.get(userId);
  if (a && a.n >= 8 && Date.now() - a.at < 10 * 60_000) throw new HttpError(429, 'Too many attempts — wait a few minutes');
  if (!(await checkSecondFactor(userId, body.code))) {
    attempts.set(userId, { n: (a && Date.now() - a.at < 10 * 60_000 ? a.n : 0) + 1, at: Date.now() });
    throw new HttpError(401, 'That code is not valid');
  }
  attempts.delete(userId);
  res.json(await completeLogin(userId));
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { ...userSelect, theme: true } });
  if (!user) throw new HttpError(401, 'User no longer exists');
  res.json(user);
});

router.patch('/me', requireAuth, async (req, res) => {
  const body = z
    .object({
      name: z.string().trim().min(1).optional(),
      color: z.string().optional(),
      title: z.string().nullable().optional(),
      theme: z.enum(['light', 'dark', 'system']).optional(),
      avatarUrl: z.string().nullable().optional(),
    })
    .parse(req.body);
  const user = await prisma.user.update({ where: { id: req.userId }, data: body, select: { ...userSelect, theme: true } });
  res.json(user);
});

router.post('/password', requireAuth, async (req, res) => {
  const body = z.object({ current: z.string(), next: z.string().min(6) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user || !(await bcrypt.compare(body.current, user.passwordHash))) throw badRequest('Current password is incorrect');
  await prisma.user.update({ where: { id: req.userId }, data: { passwordHash: await bcrypt.hash(body.next, 10) } });
  res.json({ ok: true });
});

export default router;

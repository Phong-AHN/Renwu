import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';

try {
  process.loadEnvFile();
} catch {
  /* .env is optional */
}

export const prisma = new PrismaClient();
export const JWT_SECRET = process.env.JWT_SECRET || 'renwu-dev-secret-change-me';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId: string;
      socketId?: string;
    }
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`);
export const badRequest = (msg: string) => new HttpError(400, msg);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, msg);

export function signToken(userId: string) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '30d' });
}

/** Short-lived proof that the password was right, exchanged for a session after the 2FA code. */
export function sign2faTicket(userId: string) {
  return jwt.sign({ sub: userId, purpose: '2fa' }, `${JWT_SECRET}:2fa-ticket`, { expiresIn: '10m' });
}
export function verify2faTicket(ticket: string): string | null {
  try {
    const p = jwt.verify(ticket, `${JWT_SECRET}:2fa-ticket`) as { sub?: string; purpose?: string };
    return p.purpose === '2fa' ? (p.sub ?? null) : null;
  } catch {
    return null;
  }
}

export function verifyToken(token: string): string | null {
  return verifyTokenClaims(token)?.sub ?? null;
}

function verifyTokenClaims(token: string): { sub: string; iat: number } | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub?: string; iat?: number };
    return payload.sub ? { sub: payload.sub, iat: payload.iat ?? 0 } : null;
  } catch {
    return null;
  }
}

/** Public address of the app (links in e-mails). Never taken from request headers. */
export const appUrl = () =>
  (process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173')).replace(/\/+$/, '');

/* Sessions issued before a user's `sessionsValidAfter` are refused (cached for 30 s per user). */
const cutoffs = new Map<string, { at: number; value: number }>();
async function sessionCutoff(userId: string) {
  const c = cutoffs.get(userId);
  if (c && Date.now() - c.at < 30_000) return c.value;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { sessionsValidAfter: true } });
  const value = u?.sessionsValidAfter?.getTime() ?? 0;
  cutoffs.set(userId, { at: Date.now(), value });
  return value;
}

/** Sign a person out everywhere; returns a fresh session token for the current device. */
export async function revokeSessions(userId: string) {
  const at = new Date(Math.floor(Date.now() / 1000) * 1000); // JWT iat has second precision
  await prisma.user.update({ where: { id: userId }, data: { sessionsValidAfter: at } });
  cutoffs.set(userId, { at: Date.now(), value: at.getTime() });
  return signToken(userId);
}

const tokenSeen = new Map<string, number>();

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
  let userId: string | null = null;
  if (token && !token.startsWith('rw_')) {
    const claims = verifyTokenClaims(token);
    if (claims && claims.iat * 1000 < (await sessionCutoff(claims.sub))) return next(new HttpError(401, 'Your session ended — please sign in again'));
    userId = claims?.sub ?? null;
  }
  if (token?.startsWith('rw_')) {
    // Personal API token (Settings → API).
    const hash = createHash('sha256').update(token).digest('hex');
    const row = await prisma.apiToken.findUnique({ where: { tokenHash: hash }, select: { id: true, userId: true } }).catch(() => null);
    if (row) {
      userId = row.userId;
      if (Date.now() - (tokenSeen.get(row.id) ?? 0) > 60_000) {
        tokenSeen.set(row.id, Date.now());
        void prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
      }
    }
  }
  if (!userId) return next(new HttpError(401, 'Not authenticated'));
  req.userId = userId;
  req.socketId = req.header('x-socket-id') || undefined;
  next();
}

export const userSelect = {
  id: true,
  name: true,
  email: true,
  color: true,
  avatarUrl: true,
  title: true,
} as const;

export function parseJSON<T = unknown>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function toDate(v: unknown): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v as string);
  return isNaN(d.getTime()) ? null : d;
}

/** Strip HTML to plain text for notifications / previews. */
export function htmlToText(html: string, max = 140) {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

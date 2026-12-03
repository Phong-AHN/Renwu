/*
 * "Sign in with Google": verify the ID token Google Identity Services gives the browser.
 * The token is an RS256 JWT signed with one of Google's rotating keys; we check signature, audience
 * (our OAuth client id), issuer, expiry and that Google verified the e-mail address.
 * Enabled only when GOOGLE_CLIENT_ID is set.
 */
import { createPublicKey, type KeyObject } from 'crypto';
import jwt from 'jsonwebtoken';
import { HttpError } from './core.js';

const CERTS_URL = process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
export const googleClientId = () => process.env.GOOGLE_CLIENT_ID || null;

let cache: { until: number; keys: Map<string, KeyObject> } | null = null;

async function signingKeys(force = false) {
  if (!force && cache && cache.until > Date.now()) return cache.keys;
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new HttpError(502, 'Could not reach Google to check the sign-in');
  const body = (await res.json()) as { keys?: (Record<string, string> & { kid: string })[] };
  const keys = new Map<string, KeyObject>();
  for (const k of body.keys ?? []) keys.set(k.kid, createPublicKey({ key: k, format: 'jwk' }));
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  cache = { until: Date.now() + Math.min(maxAge, 24 * 3600) * 1000, keys };
  return keys;
}

export interface GoogleProfile {
  email: string;
  name: string;
  picture: string | null;
}

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleProfile> {
  const clientId = googleClientId();
  if (!clientId) throw new HttpError(400, 'Google sign-in is not set up on this server');
  const kid = (jwt.decode(idToken, { complete: true })?.header as { kid?: string } | undefined)?.kid;
  if (!kid) throw new HttpError(401, 'Invalid Google sign-in');
  let key = (await signingKeys()).get(kid);
  if (!key) key = (await signingKeys(true)).get(kid); // keys rotate
  if (!key) throw new HttpError(401, 'Invalid Google sign-in');
  let p: Record<string, unknown>;
  try {
    p = jwt.verify(idToken, key, { algorithms: ['RS256'], audience: clientId, issuer: ['accounts.google.com', 'https://accounts.google.com'] }) as Record<string, unknown>;
  } catch {
    throw new HttpError(401, 'Invalid or expired Google sign-in');
  }
  const verified = p.email_verified === true || p.email_verified === 'true';
  if (typeof p.email !== 'string' || !verified) throw new HttpError(401, 'Your Google account e-mail is not verified');
  return {
    email: p.email.trim().toLowerCase(),
    name: String(p.name || p.email.split('@')[0]).slice(0, 80),
    picture: typeof p.picture === 'string' && p.picture.startsWith('https://') ? p.picture : null,
  };
}

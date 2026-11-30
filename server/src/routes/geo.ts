/*
 * Address search for Location fields and the Map view.
 *
 * Proxies OpenStreetMap Nominatim (or any compatible geocoder set in GEOCODER_URL) so browsers
 * don't call it directly. Following the Nominatim usage policy, requests are serialized to at most
 * one per second, identify the application with a generic User-Agent and are cached. Only the
 * address text being searched is sent — nothing about the user or workspace.
 */
import { Router } from 'express';
import { HttpError } from '../lib/core.js';
import { requireMember } from '../lib/access.js';

const router = Router();

const BASE = (process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org').replace(/\/+$/, '');
const USER_AGENT = process.env.GEOCODER_USER_AGENT || 'Renwu/1.0 (self-hosted project management app)';
const MIN_GAP_MS = 1100;
const MAX_WAITING = 25;
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const CACHE_MAX = 2000;

export interface GeoResult {
  address: string;
  lat: number;
  lng: number;
}

const cache = new Map<string, { at: number; results: GeoResult[] }>();
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;
let waiting = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function lookup(q: string, lang: string | undefined): Promise<GeoResult[]> {
  if (waiting >= MAX_WAITING) throw new HttpError(429, 'Address search is busy, try again in a moment');
  waiting++;
  const run = queue.then(async () => {
    const gap = lastCall + MIN_GAP_MS - Date.now();
    if (gap > 0) await sleep(gap);
    lastCall = Date.now();
    const url = `${BASE}/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(lang ? { 'Accept-Language': lang } : {}) },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`geocoder answered ${res.status}`);
    const rows = (await res.json()) as { display_name?: unknown; lat?: unknown; lon?: unknown }[];
    return (Array.isArray(rows) ? rows : [])
      .map((r) => ({ address: String(r.display_name ?? ''), lat: Number(r.lat), lng: Number(r.lon) }))
      .filter((r) => r.address && Number.isFinite(r.lat) && Number.isFinite(r.lng));
  });
  queue = run.catch(() => undefined);
  try {
    return await run;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error('[geocode]', e instanceof Error ? e.message : e);
    throw new HttpError(502, 'Address search is unavailable right now');
  } finally {
    waiting--;
  }
}

router.get('/geocode', async (req, res) => {
  await requireMember(req.userId, String(req.query.workspaceId || ''));
  const q = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (q.length < 3) return res.json([]);
  // Only a language tag (e.g. "vi-VN,vi;q=0.9") is forwarded so results come back in it.
  const lang = String(req.header('accept-language') || '').slice(0, 60).replace(/[^\w,;=.\- ]/g, '') || undefined;
  const key = `${lang ?? ''}|${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return res.json(hit.results);
  const results = await lookup(q, lang);
  cache.delete(key);
  cache.set(key, { at: Date.now(), results });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  res.json(results);
});

export default router;

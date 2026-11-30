/* Minimal ClickUp REST client tuned for bulk export: rate-limit aware, retrying, cancellable. */

export class ImportCancelled extends Error {
  constructor() {
    super('Import cancelled');
  }
}

export class ClickUpError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

type QueryValue = string | number | boolean | undefined | null;

interface ClientOptions {
  token: string;
  baseUrl?: string;
  /** Polled every few seconds; return true to abort with ImportCancelled. */
  isCancelled?: () => Promise<boolean>;
  /** Called when we pause for the rate limit (ms). */
  onRateLimit?: (waitMs: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hosts that may receive the API token. Anything else (e.g. third-party attachment links) gets no credentials. */
const TRUSTED_HOST = /(^|\.)clickup\.com$|(^|\.)clickup-attachments\.com$/i;

export class ClickUpClient {
  readonly base: string;
  requests = 0;
  private lastCancelCheck = 0;

  constructor(private o: ClientOptions) {
    this.base = (o.baseUrl ?? process.env.CLICKUP_API_BASE ?? 'https://api.clickup.com').replace(/\/$/, '');
  }

  async get<T = any>(path: string, query: Record<string, QueryValue> = {}): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));

    for (let attempt = 0; attempt < 30; attempt++) {
      await this.checkCancel();
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Authorization: this.o.token, Accept: 'application/json' },
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        if (attempt < 5) {
          await this.pause(1000 * 2 ** attempt);
          continue;
        }
        throw new ClickUpError(0, `Network error talking to ClickUp: ${(e as Error).message}`);
      }
      this.requests++;
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const remaining = Number(res.headers.get('x-ratelimit-remaining'));

      if (res.status === 429) {
        await this.waitForReset(reset);
        continue;
      }
      if (res.status >= 500 && attempt < 5) {
        await this.pause(1000 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      if (!res.ok) {
        const msg = (body && typeof body === 'object' && (body.err || body.error || body.message)) || res.statusText || 'Request failed';
        throw new ClickUpError(res.status, `${res.status} ${msg} (${path})`, body);
      }
      // Stay just under the limit when ClickUp tells us where we are.
      if (Number.isFinite(remaining) && remaining <= 1 && Number.isFinite(reset) && reset > 0) await this.waitForReset(reset);
      return body as T;
    }
    throw new ClickUpError(429, `Gave up after repeated rate limiting (${path})`);
  }

  /**
   * Only ClickUp-hosted files are fetched (with the token). Other links — Google Drive, Dropbox, or
   * anything pointing at internal hosts — are kept as links, so the importer can't be used for SSRF.
   */
  canDownload(fileUrl: string) {
    try {
      const url = new URL(fileUrl);
      if (fileUrl.startsWith(this.base + '/')) return true; // the configured API host (tests use a local mock)
      return url.protocol === 'https:' && TRUSTED_HOST.test(url.hostname);
    } catch {
      return false;
    }
  }

  /** Download a ClickUp-hosted file. Returns null when it is larger than maxBytes. */
  async download(fileUrl: string, maxBytes: number): Promise<{ buffer: Buffer; contentType: string } | null> {
    if (!this.canDownload(fileUrl)) throw new ClickUpError(0, 'Refusing to download from an untrusted host');
    const url = new URL(fileUrl);
    const headers: Record<string, string> = { Authorization: this.o.token };
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.checkCancel();
      try {
        // Follow redirects by hand: only to https URLs, and the token never leaves ClickUp hosts.
        let res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(120_000) });
        for (let hop = 0; hop < 5 && res.status >= 300 && res.status < 400 && res.headers.get('location'); hop++) {
          const next = new URL(res.headers.get('location')!, url);
          if (next.protocol !== 'https:' && !next.href.startsWith(this.base + '/')) throw new ClickUpError(0, 'Unsafe redirect');
          const h: Record<string, string> = TRUSTED_HOST.test(next.hostname) ? headers : {};
          res = await fetch(next, { headers: h, redirect: 'manual', signal: AbortSignal.timeout(120_000) });
        }
        if (res.status === 429) {
          await this.waitForReset(Number(res.headers.get('x-ratelimit-reset')));
          continue;
        }
        if (!res.ok) throw new ClickUpError(res.status, `Download failed (${res.status})`);
        const len = Number(res.headers.get('content-length'));
        if (Number.isFinite(len) && len > maxBytes) return null;
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.length > maxBytes) return null;
        return { buffer, contentType: res.headers.get('content-type') || 'application/octet-stream' };
      } catch (e) {
        if (e instanceof ImportCancelled) throw e;
        if (attempt === 2) throw e;
        await this.pause(1500 * (attempt + 1));
      }
    }
    return null;
  }

  private async waitForReset(reset: number) {
    let ms = 60_000;
    if (Number.isFinite(reset) && reset > 0) {
      const resetMs = reset > 1e12 ? reset : reset * 1000; // header may be seconds or ms
      ms = Math.min(65_000, Math.max(1_000, resetMs - Date.now() + 500));
    }
    this.o.onRateLimit?.(ms);
    await this.pause(ms);
  }

  /** Sleep in small slices so a cancel request takes effect quickly. */
  private async pause(ms: number) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await this.checkCancel(true);
      await sleep(Math.min(2_000, end - Date.now()));
    }
  }

  private async checkCancel(force = false) {
    if (!this.o.isCancelled) return;
    if (!force && Date.now() - this.lastCancelCheck < 3_000) return;
    this.lastCancelCheck = Date.now();
    if (await this.o.isCancelled()) throw new ImportCancelled();
  }
}

/* Pure mapping helpers: ClickUp payloads → Renwu values. No I/O here, so they're easy to test. */
import { Marked, type Tokens } from 'marked';

const PALETTE = ['#7B68EE', '#FF5C93', '#0AB4FF', '#00B884', '#FFA12F', '#E44C4C', '#9B59B6', '#1ABC9C', '#F8AE00', '#5F55EE'];

export function normColor(c: unknown, fallbackIndex = 0): string {
  if (typeof c === 'string') {
    const s = c.trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
    if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + [...s.slice(1)].map((x) => x + x).join('')).toUpperCase();
  }
  return PALETTE[Math.abs(fallbackIndex) % PALETTE.length];
}

/** ClickUp timestamps are Unix-ms strings or numbers. */
export function msToDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n < 1e11 ? n * 1000 : n);
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const STATUS_TYPE: Record<string, 'open' | 'active' | 'done' | 'closed'> = {
  open: 'open',
  custom: 'active',
  done: 'done',
  closed: 'closed',
};

export function priorityOf(p: any): number | null {
  if (!p) return null;
  const byName: Record<string, number> = { urgent: 1, high: 2, normal: 3, low: 4 };
  const name = String(p.priority ?? '').toLowerCase();
  if (byName[name]) return byName[name];
  const id = Number(p.id);
  return id >= 1 && id <= 4 ? id : null;
}

export function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function textToHtml(text: string | null | undefined) {
  const t = (text ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) return '';
  return t
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/* Markdown → HTML that the TipTap editor understands (GFM task lists become TipTap task items). */
const md = new Marked({ gfm: true, breaks: true });
md.use({
  renderer: {
    list(token: Tokens.List) {
      const body = token.items.map((item) => this.listitem(item)).join('');
      if (token.items.some((i) => i.task)) return `<ul data-type="taskList">${body}</ul>`;
      if (token.ordered) return `<ol${token.start && token.start !== 1 ? ` start="${token.start}"` : ''}>${body}</ol>`;
      return `<ul>${body}</ul>`;
    },
    listitem(item: Tokens.ListItem) {
      const tokens = item.tokens.filter((t) => t.type !== 'checkbox');
      const inner = this.parser.parse(tokens, !!item.loose);
      if (item.task) {
        const content = inner.trim().startsWith('<p') ? inner : `<p>${inner}</p>`;
        return `<li data-type="taskItem" data-checked="${item.checked ? 'true' : 'false'}">${content}</li>`;
      }
      return `<li>${inner}</li>`;
    },
    // Raw HTML in markdown is dropped (line breaks excepted); the editor schema would discard it anyway.
    html(token: Tokens.HTML | Tokens.Tag) {
      return /^<br\s*\/?>$/i.test(token.text.trim()) ? '<br>' : '';
    },
  },
});

export function mdToHtml(markdown: string | null | undefined): string {
  const src = (markdown ?? '').trim();
  if (!src) return '';
  try {
    return (md.parse(src, { async: false }) as string).trim();
  } catch {
    return textToHtml(src);
  }
}

/** Plain text from markdown/HTML for short previews (chat channel descriptions etc.). */
export function stripMarkdown(s: unknown, max = 500): string {
  const t = String(s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`#>~]|\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

const EMOJI: Record<string, string> = {
  thumbsup: '👍',
  '+1': '👍',
  thumbsdown: '👎',
  heart: '❤️',
  tada: '🎉',
  smile: '😄',
  laughing: '😆',
  joy: '😂',
  rocket: '🚀',
  eyes: '👀',
  fire: '🔥',
  white_check_mark: '✅',
  pray: '🙏',
  clap: '👏',
  100: '💯',
};

/** Reaction name or emoji → a unicode emoji we can store, or null. */
export function emojiOf(r: unknown): string | null {
  const s = String(r ?? '').replace(/:/g, '').trim();
  if (!s) return null;
  if (/[^\x00-\x7F]/.test(s)) return s.slice(0, 16);
  return EMOJI[s.toLowerCase()] ?? null;
}

export interface MentionTarget {
  id: string;
  name: string;
}

/**
 * ClickUp comment rich text is an array of segments like
 * { text, attributes?: { bold, italic, code, link, ... }, type?: 'tag', user?: { id, username } }.
 * Unknown shapes fall back to the plain `comment_text`.
 */
export function commentToHtml(segments: unknown, plain: string | undefined, resolveUser: (cuId: string) => MentionTarget | null): string {
  if (!Array.isArray(segments) || !segments.length) return textToHtml(plain);
  let inline = '';
  for (const seg of segments as any[]) {
    if (!seg || typeof seg !== 'object') continue;
    if ((seg.type === 'tag' || seg.type === 'user_mention') && seg.user?.id) {
      const u = resolveUser(String(seg.user.id));
      if (u) {
        inline += `<span data-type="mention" class="mention" data-id="${escapeHtml(u.id)}" data-label="${escapeHtml(u.name)}">@${escapeHtml(u.name)}</span>`;
        continue;
      }
    }
    let text = escapeHtml(String(seg.text ?? ''));
    const a = seg.attributes ?? {};
    if (a.code || a['code-block']) text = `<code>${text}</code>`;
    if (a.bold) text = `<strong>${text}</strong>`;
    if (a.italic) text = `<em>${text}</em>`;
    if (a.strike) text = `<s>${text}</s>`;
    if (a.underline) text = `<u>${text}</u>`;
    if (typeof a.link === 'string' && /^https?:\/\//i.test(a.link)) text = `<a href="${escapeHtml(a.link)}">${text}</a>`;
    inline += text;
  }
  const paragraphs = inline
    .split('\n')
    .map((p) => p.trim())
    .filter((p, i, arr) => p || (i > 0 && i < arr.length - 1));
  const html = paragraphs.map((p) => `<p>${p}</p>`).join('');
  return html || textToHtml(plain);
}

/* ----------------------------- Custom fields ----------------------------- */

export type RenwuFieldType = 'text' | 'number' | 'dropdown' | 'labels' | 'date' | 'checkbox' | 'url' | 'email' | 'currency' | 'rating' | 'progress' | 'location';

export function fieldTypeOf(cuType: string): RenwuFieldType | null {
  const map: Record<string, RenwuFieldType> = {
    drop_down: 'dropdown',
    labels: 'labels',
    text: 'text',
    short_text: 'text',
    phone: 'text',
    location: 'location',
    users: 'text',
    number: 'number',
    currency: 'currency',
    date: 'date',
    checkbox: 'checkbox',
    url: 'url',
    email: 'email',
    emoji: 'rating',
    manual_progress: 'progress',
    automatic_progress: 'progress',
  };
  return map[cuType] ?? null;
}

export interface FieldOption {
  id: string;
  name: string;
  color: string;
  orderindex: number | null;
}

export function fieldOptions(def: any): FieldOption[] {
  const opts = Array.isArray(def?.type_config?.options) ? def.type_config.options : [];
  return opts.map((o: any, i: number) => ({
    id: String(o.id ?? i),
    name: String(o.name ?? o.label ?? `Option ${i + 1}`),
    color: normColor(o.color, i),
    orderindex: num(o.orderindex),
  }));
}

/** Convert a task's custom field value into Renwu's stored value (undefined = skip). */
export function fieldValue(cuType: string, value: unknown, options: FieldOption[]): unknown {
  if (value === null || value === undefined || value === '') return undefined;
  switch (cuType) {
    case 'drop_down': {
      // The value is the option's orderindex (sometimes its id).
      const byIndex = options.find((o) => o.orderindex !== null && o.orderindex === Number(value));
      const byId = options.find((o) => o.id === String(value));
      const byPos = Number.isInteger(Number(value)) ? options[Number(value)] : undefined;
      return (byIndex ?? byId ?? byPos)?.id;
    }
    case 'labels': {
      const ids = (Array.isArray(value) ? value : [value]).map(String).filter((id) => options.some((o) => o.id === id));
      return ids.length ? ids : undefined;
    }
    case 'number':
    case 'currency':
      return num(value) ?? undefined;
    case 'emoji':
      return num(value) ?? undefined;
    case 'manual_progress':
    case 'automatic_progress': {
      const v = typeof value === 'object' ? (value as any).percent_completed ?? (value as any).percent_complete : value;
      const n = num(v);
      return n === null ? undefined : Math.max(0, Math.min(100, Math.round(n <= 1 && n > 0 ? n * 100 : n)));
    }
    case 'date': {
      const d = msToDate(value);
      return d ? d.toISOString() : undefined;
    }
    case 'checkbox':
      return value === true || value === 'true' || value === 1 || value === '1' ? true : undefined;
    case 'users': {
      const names = (Array.isArray(value) ? value : [])
        .map((u: any) => u?.username || u?.email)
        .filter(Boolean)
        .join(', ');
      return names || undefined;
    }
    case 'location': {
      // { location: { lat, lng }, formatted_address } — keep the coordinates for the Map view.
      if (typeof value !== 'object') return { address: String(value) };
      const v = value as any;
      const address = String(v.formatted_address ?? v.address ?? '').trim();
      const lat = Number(v.location?.lat ?? v.lat);
      const lng = Number(v.location?.lng ?? v.lng);
      const geo = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? { lat, lng } : {};
      return (address || 'lat' in geo) ? { address: address || `${lat}, ${lng}`, ...geo } : undefined;
    }
    default:
      return typeof value === 'object' ? undefined : String(value);
  }
}

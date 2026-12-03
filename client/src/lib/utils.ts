import clsx, { type ClassValue } from 'clsx';
import {
  differenceInCalendarDays,
  format,
  formatDistanceToNowStrict,
  isSameYear,
  isToday,
  isTomorrow,
  isYesterday,
  startOfDay,
} from 'date-fns';
import type { StatusType, Task } from './types';

export const cn = (...v: ClassValue[]) => clsx(v);

export const PRIORITIES = [
  { value: 1, label: 'Urgent', color: '#F50000' },
  { value: 2, label: 'High', color: '#FFCC00' },
  { value: 3, label: 'Normal', color: '#6FDDFF' },
  { value: 4, label: 'Low', color: '#D8D8D8' },
] as const;
export const priorityMeta = (p: number | null | undefined) => PRIORITIES.find((x) => x.value === p) ?? null;

export const PALETTE = [
  '#7B68EE',
  '#FF5C93',
  '#0AB4FF',
  '#00B884',
  '#FFA12F',
  '#E44C4C',
  '#9B59B6',
  '#1ABC9C',
  '#F8AE00',
  '#5F55EE',
  '#E16B16',
  '#656F7D',
  '#87909E',
  '#008844',
  '#3D8BFD',
  '#B660E0',
];

export const STATUS_TYPE_ORDER: Record<StatusType, number> = { open: 0, active: 1, done: 2, closed: 3 };
export const isDone = (type: string | undefined) => type === 'done' || type === 'closed';

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function customId(prefix: string | undefined, seq: number) {
  return `${prefix || 'RW'}-${seq}`;
}

/** ClickUp-style relative due-date label. */
export function dueLabel(date: string | Date | null | undefined, withTime = false) {
  if (!date) return '';
  const d = new Date(date);
  const t = withTime ? `, ${format(d, d.getMinutes() ? 'h:mm a' : 'h a').toLowerCase()}` : '';
  if (isToday(d)) return 'Today' + t;
  if (isTomorrow(d)) return 'Tomorrow' + t;
  if (isYesterday(d)) return 'Yesterday' + t;
  const diff = differenceInCalendarDays(d, new Date());
  if (diff > 1 && diff < 7) return format(d, 'EEE') + t;
  return (isSameYear(d, new Date()) ? format(d, 'MMM d') : format(d, 'MMM d, yyyy')) + t;
}

export function dueTone(task: Pick<Task, 'dueDate' | 'status'>) {
  if (!task.dueDate || isDone(task.status.type)) return 'text-fg-muted';
  const diff = differenceInCalendarDays(new Date(task.dueDate), new Date());
  if (diff < 0) return 'text-[#E44C4C]';
  if (diff === 0) return 'text-[#E16B16]';
  return 'text-fg-muted';
}

export const isOverdue = (task: Pick<Task, 'dueDate' | 'status'>) =>
  !!task.dueDate && !isDone(task.status.type) && startOfDay(new Date(task.dueDate)) < startOfDay(new Date());

export function timeAgo(date: string | Date) {
  const d = new Date(date);
  const secs = (Date.now() - d.getTime()) / 1000;
  if (secs < 45) return 'just now';
  if (secs < 3600 * 24 * 6) return formatDistanceToNowStrict(d, { addSuffix: true });
  return isSameYear(d, new Date()) ? format(d, 'MMM d') : format(d, 'MMM d, yyyy');
}

export function fullDate(date: string | Date) {
  return format(new Date(date), "MMM d, yyyy 'at' h:mm a");
}

/** Seconds → "1h 20m" */
export function formatDuration(seconds: number, opts: { seconds?: boolean } = {}) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (opts.seconds) {
    const sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  if (!h && !m) return s ? '<1m' : '0m';
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

/** Minutes → "2h 30m" */
export const formatMinutes = (min: number | null | undefined) => (min ? formatDuration(min * 60) : '');

/** Parse "1h 30m", "90m", "1.5h", "2" (hours) → minutes. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let total = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|d|days?)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (!m[1]) continue;
    matched = true;
    const n = parseFloat(m[1]);
    const unit = m[2] || 'h';
    if (unit.startsWith('d')) total += n * 8 * 60;
    else if (unit.startsWith('h')) total += n * 60;
    else total += n;
  }
  return matched ? Math.round(total) : null;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatMoney(v: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(v);
  } catch {
    return `${v} ${currency}`;
  }
}

/** Order value for inserting between two neighbours (fractional indexing). */
export function orderBetween(before?: number, after?: number) {
  if (before === undefined && after === undefined) return Date.now();
  if (before === undefined) return after! - 1000;
  if (after === undefined) return before + 1000;
  return (before + after) / 2;
}

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/** Atom of a due date set to end of working day (local). */
export function atDueTime(d: Date) {
  const x = new Date(d);
  x.setHours(17, 0, 0, 0);
  return x;
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function readableTextColor(hex: string) {
  const c = hex.replace('#', '');
  if (c.length < 6) return '#fff';
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165 ? '#292d34' : '#fff';
}

export function copyToClipboard(text: string) {
  return navigator.clipboard?.writeText(text);
}

/** A Location field value: `{ address, lat, lng }` (older values are plain address text). */
export interface GeoValue {
  address: string;
  lat?: number;
  lng?: number;
}
export function locationValue(v: unknown): GeoValue | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'object' || Array.isArray(v)) return { address: String(v) };
  const o = v as Record<string, unknown>;
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  const pinned = o.lat !== null && o.lat !== undefined && o.lng !== null && o.lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng);
  const address = String(o.address ?? '').trim();
  if (!address && !pinned) return null;
  return { address: address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`, ...(pinned ? { lat, lng } : {}) };
}
/** Text of any field value for search, filters, sorting and CSV. */
export const fieldText = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) && 'address' in v ? String((v as GeoValue).address) : String(v));

/** Long spans for Time in Status / cycle time: "3d 4h", "5h 20m", "12m". */
export function humanSpan(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return m ? `${m}m` : '<1m';
}

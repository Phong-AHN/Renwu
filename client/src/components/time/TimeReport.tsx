import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, endOfMonth, format, startOfDay, startOfMonth, startOfWeek, subMonths } from 'date-fns';
import { Download } from 'lucide-react';
import { api } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { TimeEntry } from '../../lib/types';
import { cn, formatDuration } from '../../lib/utils';
import { downloadCsv } from '../../lib/csv';
import { Avatar } from '../ui/Avatar';

type GroupKey = 'person' | 'list' | 'task' | 'tag' | 'day';
const tagsOf = (e: TimeEntry): string[] => {
  try {
    return JSON.parse(e.tags ?? '[]');
  } catch {
    return [];
  }
};

/** Time report: totals for any period, grouped by person, List, task, tag or day; CSV export. */
export function TimeReport() {
  const wd = useWorkspace()!;
  const today = startOfDay(new Date());
  const presets: Record<string, [Date, Date]> = {
    'This week': [startOfWeek(today, { weekStartsOn: 1 }), addDays(startOfWeek(today, { weekStartsOn: 1 }), 7)],
    'Last week': [addDays(startOfWeek(today, { weekStartsOn: 1 }), -7), startOfWeek(today, { weekStartsOn: 1 })],
    'This month': [startOfMonth(today), addDays(endOfMonth(today), 1)],
    'Last month': [startOfMonth(subMonths(today, 1)), startOfMonth(today)],
  };
  const [preset, setPreset] = useState('This week');
  const [range, setRange] = useState<[Date, Date]>(presets['This week']);
  const [group, setGroup] = useState<GroupKey>('person');
  const [billable, setBillable] = useState<'all' | 'yes' | 'no'>('all');
  const { data } = useQuery({
    queryKey: ['time', 'report', wd.ws.id, range[0].toISOString(), range[1].toISOString()],
    queryFn: () => api.get<TimeEntry[]>(`/time?workspaceId=${wd.ws.id}&from=${range[0].toISOString()}&to=${range[1].toISOString()}`),
  });
  const entries = (data ?? []).filter((e) => e.endedAt && (billable === 'all' || (billable === 'yes') === e.billable));
  const rows = useMemo(() => {
    const map = new Map<string, { key: string; label: string; seconds: number; billable: number; count: number; color?: string; userId?: string }>();
    const add = (key: string, label: string, e: TimeEntry, extra: { color?: string; userId?: string } = {}) => {
      const r = map.get(key) ?? { key, label, seconds: 0, billable: 0, count: 0, ...extra };
      r.seconds += e.duration;
      if (e.billable) r.billable += e.duration;
      r.count++;
      map.set(key, r);
    };
    for (const e of entries) {
      if (group === 'person') add(e.userId, e.user.name, e, { color: e.user.color, userId: e.userId });
      else if (group === 'task') add(e.taskId, e.task?.name ?? 'Deleted task', e);
      else if (group === 'list') {
        const l = e.task ? wd.listMap.get(e.task.listId) : undefined;
        add(l?.id ?? 'none', l?.name ?? 'Other', e, { color: l?.color ?? undefined });
      } else if (group === 'day') add(format(new Date(e.startedAt), 'yyyy-MM-dd'), format(new Date(e.startedAt), 'EEE, MMM d'), e);
      else {
        const tags = tagsOf(e);
        if (!tags.length) add('__none', 'No tag', e);
        for (const t of tags) add(t, t, e);
      }
    }
    return [...map.values()].sort((a, b) => (group === 'day' ? a.key.localeCompare(b.key) : b.seconds - a.seconds));
  }, [entries, group, wd.listMap]);
  const total = entries.reduce((s, e) => s + e.duration, 0);
  const totalBillable = entries.filter((e) => e.billable).reduce((s, e) => s + e.duration, 0);
  const exportCsv = () =>
    downloadCsv(`time-${format(range[0], 'yyyy-MM-dd')}_${format(addDays(range[1], -1), 'yyyy-MM-dd')}.csv`, [
      ['Date', 'Person', 'Task', 'List', 'Duration (h)', 'Billable', 'Tags', 'Note'],
      ...entries.map((e) => [
        format(new Date(e.startedAt), 'yyyy-MM-dd HH:mm'),
        e.user.name,
        e.task?.name ?? '',
        e.task ? (wd.listMap.get(e.task.listId)?.name ?? '') : '',
        (e.duration / 3600).toFixed(2),
        e.billable ? 'yes' : 'no',
        tagsOf(e).join(', '),
        e.description,
      ]),
    ]);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[960px] px-6 py-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {Object.keys(presets).map((p) => (
            <button key={p} onClick={() => (setPreset(p), setRange(presets[p]))} className={cn('rounded-md px-2.5 py-1 text-[13px]', preset === p ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
              {p}
            </button>
          ))}
          <input type="date" className="input h-8 w-[140px]" value={format(range[0], 'yyyy-MM-dd')} onChange={(e) => e.target.value && (setPreset(''), setRange([startOfDay(new Date(e.target.value)), range[1]]))} />
          <span className="text-fg-faint">→</span>
          <input type="date" className="input h-8 w-[140px]" value={format(addDays(range[1], -1), 'yyyy-MM-dd')} onChange={(e) => e.target.value && (setPreset(''), setRange([range[0], addDays(startOfDay(new Date(e.target.value)), 1)]))} />
          <div className="flex-1" />
          <button className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={!entries.length}>
            <Download size={13} /> Export CSV
          </button>
        </div>
        <div className="mb-4 grid grid-cols-3 gap-3">
          {[
            ['Total', formatDuration(total)],
            ['Billable', formatDuration(totalBillable)],
            ['Entries', String(entries.length)],
          ].map(([l, v]) => (
            <div key={l} className="card p-4">
              <div className="text-[24px] font-bold tabular-nums">{v}</div>
              <div className="text-xs text-fg-muted">{l}</div>
            </div>
          ))}
        </div>
        <div className="card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[13px]">
            <span className="text-fg-muted">Group by</span>
            {(['person', 'list', 'task', 'tag', 'day'] as const).map((g) => (
              <button key={g} onClick={() => setGroup(g)} className={cn('rounded-md px-2 py-0.5 capitalize', group === g ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
                {g}
              </button>
            ))}
            <div className="flex-1" />
            <select className="input h-7 w-[130px] py-0 text-xs" value={billable} onChange={(e) => setBillable(e.target.value as typeof billable)}>
              <option value="all">All time</option>
              <option value="yes">Billable only</option>
              <option value="no">Non-billable</option>
            </select>
          </div>
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
              {r.userId && <Avatar user={wd.memberMap.get(r.userId) ?? { name: r.label, color: r.color ?? '#7B68EE' }} size="xs" />}
              <span className="w-[260px] truncate font-medium">{r.label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-hover">
                <div className="h-full rounded-full" style={{ width: `${total ? (r.seconds / total) * 100 : 0}%`, background: r.color || '#7B68EE' }} />
              </div>
              <span className="w-[70px] text-right text-xs text-fg-faint">{r.count} entr{r.count === 1 ? 'y' : 'ies'}</span>
              <span className="w-[80px] text-right font-semibold tabular-nums">{formatDuration(r.seconds)}</span>
            </div>
          ))}
          {!rows.length && <div className="py-10 text-center text-[13px] text-fg-faint">No time tracked in this period.</div>}
        </div>
      </div>
    </div>
  );
}

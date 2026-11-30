import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { addDays, addWeeks, eachDayOfInterval, format, isToday, startOfDay, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight, Clock, Plus } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useMe, useWorkspace } from '../lib/hooks';
import type { TimeEntry } from '../lib/types';
import { cn, formatDuration, parseDuration } from '../lib/utils';
import { useUI } from '../store/ui';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader, StatusDot } from '../components/ui/misc';
import { Popover } from '../components/ui/Popover';
import { TaskSearchMenu } from '../components/task/TaskSections';
import { TimeReport } from '../components/time/TimeReport';

function AddTime({ taskId, day, close }: { taskId: string; day: Date; close: () => void }) {
  const [v, setV] = useState('');
  const save = async () => {
    const min = parseDuration(v);
    if (!min) return toast.error('Enter a duration like 1h 30m');
    const start = new Date(day);
    start.setHours(9, 0, 0, 0);
    try {
      await api.post(`/tasks/${taskId}/time`, { duration: min * 60, startedAt: start.toISOString() });
      queryClient.invalidateQueries({ queryKey: ['time'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      close();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="menu w-[200px] p-2">
      <div className="menu-label px-0">{format(day, 'EEE, MMM d')}</div>
      <input autoFocus className="input" placeholder="e.g. 1h 30m" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <button className="btn btn-primary btn-sm mt-2 w-full" onClick={save}>
        Add time
      </button>
    </div>
  );
}

export default function TimesheetsPage() {
  const wd = useWorkspace()!;
  const me = useMe();
  const openTask = useUI((s) => s.openTask);
  const [week, setWeek] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [who, setWho] = useState<string>(me.id);
  const [mode, setMode] = useState<'sheet' | 'report'>('sheet');
  const [extraTasks, setExtraTasks] = useState<{ id: string; name: string; status: { color: string } }[]>([]);
  const days = eachDayOfInterval({ start: week, end: addDays(week, 6) });
  const { data, isLoading } = useQuery({
    queryKey: ['time', 'sheet', wd.ws.id, week.toISOString(), who],
    queryFn: () =>
      api.get<TimeEntry[]>(`/time?workspaceId=${wd.ws.id}&from=${week.toISOString()}&to=${addDays(week, 7).toISOString()}${who !== 'all' ? `&userId=${who}` : ''}`),
  });

  const rows = useMemo(() => {
    const map = new Map<string, { task: NonNullable<TimeEntry['task']>; perDay: number[]; users: Set<string> }>();
    for (const e of data ?? []) {
      if (!e.task) continue;
      const r = map.get(e.taskId) ?? { task: e.task, perDay: days.map(() => 0), users: new Set<string>() };
      const idx = days.findIndex((d) => startOfDay(d).getTime() === startOfDay(new Date(e.startedAt)).getTime());
      if (idx >= 0) r.perDay[idx] += e.endedAt ? e.duration : Math.floor((Date.now() - new Date(e.startedAt).getTime()) / 1000);
      r.users.add(e.userId);
      map.set(e.taskId, r);
    }
    for (const t of extraTasks) if (!map.has(t.id)) map.set(t.id, { task: { ...t, seq: 0, listId: '', status: t.status as any }, perDay: days.map(() => 0), users: new Set() });
    return [...map.values()];
  }, [data, days, extraTasks]);
  const dayTotals = days.map((_, i) => rows.reduce((s, r) => s + r.perDay[i], 0));
  const total = dayTotals.reduce((a, b) => a + b, 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <Clock size={18} className="text-fg-muted" />
        <h1 className="text-[16px] font-semibold">Timesheets</h1>
        <div className="ml-2 flex rounded-lg bg-hover p-0.5">
          {(['sheet', 'report'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={cn('rounded-md px-2.5 py-1 text-xs font-medium capitalize', mode === m ? 'bg-surface shadow-sm' : 'text-fg-muted')}>
              {m === 'sheet' ? 'Timesheet' : 'Report'}
            </button>
          ))}
        </div>
        <div className="ml-3 flex items-center gap-1">
          <button className="icon-btn" onClick={() => setWeek(addWeeks(week, -1))}>
            <ChevronLeft size={16} />
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setWeek(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
            This week
          </button>
          <button className="icon-btn" onClick={() => setWeek(addWeeks(week, 1))}>
            <ChevronRight size={16} />
          </button>
          <span className="ml-2 text-[13px] font-medium">
            {format(days[0], 'MMM d')} – {format(days[6], 'MMM d, yyyy')}
          </span>
        </div>
        <div className="flex-1" />
        <select className="input h-8 w-[180px]" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value={me.id}>My timesheet</option>
          <option value="all">Everyone</option>
          {wd.members
            .filter((m) => m.id !== me.id)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
        <span className="rounded-md bg-primary-soft px-2.5 py-1 text-[13px] font-semibold text-primary">Total {formatDuration(total)}</span>
      </div>
      {mode === 'report' ? (
        <TimeReport />
      ) : (
      <>
      <div className="min-h-0 flex-1 overflow-auto p-5">
        {isLoading ? (
          <PageLoader />
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full min-w-[900px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-subtle text-[11px] font-semibold tracking-wide text-fg-faint uppercase">
                  <th className="border-b border-line px-4 py-2.5 text-left">Task</th>
                  {days.map((d) => (
                    <th key={d.toISOString()} className={cn('w-[96px] border-b border-l border-line px-2 py-2.5 text-center', isToday(d) && 'text-primary')}>
                      {format(d, 'EEE d')}
                    </th>
                  ))}
                  <th className="w-[96px] border-b border-l border-line px-2 py-2.5 text-center">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.task.id} className="group hover:bg-hover/50">
                    <td className="border-b border-line px-4 py-2">
                      <button onClick={() => openTask(r.task.id)} className="flex max-w-[340px] items-center gap-2 text-left hover:text-primary">
                        <StatusDot color={r.task.status.color} />
                        <span className="truncate">{r.task.name}</span>
                      </button>
                      {who === 'all' && (
                        <div className="mt-1 flex -space-x-1 pl-5">
                          {[...r.users].map((u) => (
                            <Avatar key={u} user={wd.memberMap.get(u)} size="xs" ring />
                          ))}
                        </div>
                      )}
                    </td>
                    {r.perDay.map((s, i) => (
                      <td key={i} className={cn('border-b border-l border-line p-1 text-center', isToday(days[i]) && 'bg-primary-soft/30')}>
                        {who === me.id ? (
                          <Popover render={({ close }) => <AddTime taskId={r.task.id} day={days[i]} close={close} />}>
                            <button className={cn('h-8 w-full rounded-md text-[12px]', s ? 'font-medium text-fg' : 'text-fg-faint opacity-0 group-hover:opacity-100 hover:bg-hover')}>
                              {s ? formatDuration(s) : <Plus size={13} className="mx-auto" />}
                            </button>
                          </Popover>
                        ) : (
                          <span className="text-[12px]">{s ? formatDuration(s) : ''}</span>
                        )}
                      </td>
                    ))}
                    <td className="border-b border-l border-line px-2 text-center font-semibold">{formatDuration(r.perDay.reduce((a, b) => a + b, 0))}</td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={9}>
                      <EmptyState icon={<Clock />} title="No time tracked this week" description="Start a timer from any task, or add a task below to log time manually." />
                    </td>
                  </tr>
                )}
                {who === me.id && (
                  <tr>
                    <td colSpan={9} className="border-b border-line px-3 py-1.5">
                      <Popover render={({ close }) => <TaskSearchMenu onPick={(t) => (setExtraTasks((x) => [...x, { id: t.id, name: t.name, status: t.status }]), close())} />}>
                        <button className="btn btn-ghost btn-sm">
                          <Plus size={13} /> Add task to timesheet
                        </button>
                      </Popover>
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="bg-subtle font-semibold">
                  <td className="px-4 py-2.5">Total</td>
                  {dayTotals.map((s, i) => (
                    <td key={i} className="border-l border-line px-2 text-center">
                      {s ? formatDuration(s) : '–'}
                    </td>
                  ))}
                  <td className="border-l border-line px-2 text-center text-primary">{formatDuration(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
}

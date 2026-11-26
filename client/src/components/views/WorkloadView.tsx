import { useMemo, useState } from 'react';
import { addDays, addWeeks, eachDayOfInterval, format, isToday, isWeekend, startOfDay, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useWorkspace } from '../../lib/hooks';
import type { Task } from '../../lib/types';
import { cn, isDone } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { Popover } from '../ui/Popover';
import { StatusDot } from '../ui/misc';

const CAPACITY = 3; // tasks per day considered "full"

export function WorkloadView({ visible }: { visible: Task[] }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const days = eachDayOfInterval({ start: weekStart, end: addDays(weekStart, 13) });
  const open = visible.filter((t) => !isDone(t.status.type));

  const grid = useMemo(() => {
    const rows = [...wd.members.map((m) => ({ id: m.id, member: m })), { id: 'none', member: null }];
    return rows.map((r) => {
      const mine = open.filter((t) => (r.member ? t.assignees.some((a) => a.id === r.member!.id) : !t.assignees.length));
      const cells = days.map((d) => {
        const day = startOfDay(d).getTime();
        return mine.filter((t) => {
          if (!t.dueDate) return false;
          const due = startOfDay(new Date(t.dueDate)).getTime();
          const start = t.startDate ? startOfDay(new Date(t.startDate)).getTime() : due;
          return day >= Math.min(start, due) && day <= due;
        });
      });
      const unscheduled = mine.filter((t) => !t.dueDate).length;
      return { ...r, cells, total: mine.length, unscheduled };
    });
  }, [wd.members, open, days]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <button className="btn btn-secondary btn-sm" onClick={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
          This week
        </button>
        <button className="icon-btn" onClick={() => setWeekStart(addWeeks(weekStart, -1))}>
          <ChevronLeft size={16} />
        </button>
        <button className="icon-btn" onClick={() => setWeekStart(addWeeks(weekStart, 1))}>
          <ChevronRight size={16} />
        </button>
        <span className="text-[13px] font-semibold">
          {format(days[0], 'MMM d')} – {format(days[days.length - 1], 'MMM d, yyyy')}
        </span>
        <div className="flex-1" />
        <span className="flex items-center gap-3 text-[11px] text-fg-muted">
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#00B884]/70" /> Under capacity</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#F8AE00]/80" /> At capacity</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#E44C4C]/80" /> Over capacity</span>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[1100px] border-collapse text-[12px]">
          <thead className="sticky top-0 z-10 bg-app">
            <tr>
              <th className="w-[220px] border-b border-line px-4 py-2 text-left font-semibold text-fg-muted">Assignee</th>
              {days.map((d) => (
                <th key={d.toISOString()} className={cn('border-b border-l border-line px-1 py-2 font-medium', isToday(d) ? 'text-primary' : 'text-fg-faint', isWeekend(d) && 'bg-subtle')}>
                  <div>{format(d, 'EEE')}</div>
                  <div className={cn('text-[13px]', isToday(d) && 'font-bold')}>{format(d, 'd')}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid
              .filter((r) => r.member || r.total)
              .map((r) => (
                <tr key={r.id} className="hover:bg-hover/40">
                  <td className="border-b border-line px-4 py-2">
                    <div className="flex items-center gap-2">
                      {r.member ? <Avatar user={r.member} size="sm" /> : <span className="h-6 w-6 rounded-full border border-dashed border-line-strong" />}
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{r.member?.name ?? 'Unassigned'}</div>
                        <div className="text-[11px] text-fg-faint">
                          {r.total} open · {r.unscheduled} unscheduled
                        </div>
                      </div>
                    </div>
                  </td>
                  {r.cells.map((tasks, i) => {
                    const n = tasks.length;
                    const tone = n === 0 ? '' : n < CAPACITY ? 'bg-[#00B884]/20 text-[#008a63]' : n === CAPACITY ? 'bg-[#F8AE00]/25 text-[#9a6c00]' : 'bg-[#E44C4C]/20 text-[#c03030]';
                    return (
                      <td key={i} className={cn('border-b border-l border-line p-1 text-center', isWeekend(days[i]) && 'bg-subtle')}>
                        {n > 0 && (
                          <Popover
                            render={() => (
                              <div className="menu w-[260px]">
                                <div className="menu-label">
                                  {r.member?.name ?? 'Unassigned'} · {format(days[i], 'EEE, MMM d')}
                                </div>
                                {tasks.map((t) => (
                                  <button key={t.id} className="menu-item" onClick={() => openTask(t.id)}>
                                    <StatusDot color={t.status.color} />
                                    <span className="truncate">{t.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          >
                            <button className={cn('h-8 w-full rounded-md text-[12px] font-semibold', tone)}>{n}</button>
                          </Popover>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

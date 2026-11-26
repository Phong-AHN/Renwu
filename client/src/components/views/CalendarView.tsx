import { useMemo, useState } from 'react';
import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { CalendarX2, ChevronLeft, ChevronRight, PanelRightClose, PanelRightOpen, Plus } from 'lucide-react';
import { taskActions } from '../../lib/hooks';
import type { Task, ViewConfig } from '../../lib/types';
import { atDueTime, cn, isDone } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Popover } from '../ui/Popover';
import { AvatarGroup } from '../ui/Avatar';
import { PriorityFlag, StatusDot } from '../ui/misc';

function onDay(task: Task, day: Date, spans: boolean) {
  if (!task.dueDate) return false;
  if (!spans) return isSameDay(new Date(task.dueDate), day);
  const due = startOfDay(new Date(task.dueDate));
  const start = task.startDate ? startOfDay(new Date(task.startDate)) : due;
  const d = startOfDay(day);
  return d >= (start <= due ? start : due) && d <= due;
}

function Chip({ task, day, compact }: { task: Task; day: Date; compact?: boolean }) {
  const openTask = useUI((s) => s.openTask);
  const due = new Date(task.dueDate!);
  const isEnd = isSameDay(due, day);
  const done = isDone(task.status.type);
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/task', task.id);
        e.dataTransfer.setData('text/from', day.toISOString());
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={(e) => {
        e.stopPropagation();
        openTask(task.id);
      }}
      className={cn(
        'flex cursor-pointer items-center gap-1.5 truncate rounded-md border-l-[3px] bg-surface px-1.5 text-[12px] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:brightness-95',
        compact ? 'h-[22px]' : 'h-7',
        !isEnd && 'opacity-70',
        done && 'text-fg-muted line-through',
      )}
      style={{ borderLeftColor: task.status.color, background: `color-mix(in srgb, ${task.status.color} 10%, var(--surface))` }}
      title={task.name}
    >
      <span className="truncate">{task.name}</span>
      {!compact && (
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <PriorityFlag priority={task.priority} size={11} />
          <AvatarGroup users={task.assignees} size="xs" max={2} />
        </span>
      )}
    </div>
  );
}

export function CalendarView({ visible, config, setConfig }: { visible: Task[]; config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void }) {
  const mode = config.calendarMode ?? 'month';
  const [cursor, setCursor] = useState(() => new Date());
  const [panel, setPanel] = useState(true);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const openCreateTask = useUI((s) => s.openCreateTask);
  const openTask = useUI((s) => s.openTask);

  const days = useMemo(() => {
    if (mode === 'week') return eachDayOfInterval({ start: startOfWeek(cursor, { weekStartsOn: 1 }), end: endOfWeek(cursor, { weekStartsOn: 1 }) });
    return eachDayOfInterval({
      start: startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }),
      end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }),
    });
  }, [cursor, mode]);
  const scheduled = visible.filter((t) => t.dueDate);
  const unscheduled = visible.filter((t) => !t.dueDate && !isDone(t.status.type));

  const drop = (e: React.DragEvent, day: Date) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData('text/task');
    const from = e.dataTransfer.getData('text/from');
    const task = visible.find((t) => t.id === id);
    if (!task) return;
    if (!task.dueDate) {
      taskActions.update(task, { dueDate: atDueTime(day).toISOString() });
      return;
    }
    const delta = differenceInCalendarDays(day, from ? new Date(from) : new Date(task.dueDate));
    if (!delta) return;
    const due = addDays(new Date(task.dueDate), delta);
    const patch: Record<string, string> = { dueDate: due.toISOString() };
    if (task.startDate) patch.startDate = addDays(new Date(task.startDate), delta).toISOString();
    taskActions.update(task, patch);
  };

  const title = mode === 'week' ? `${format(days[0], 'MMM d')} – ${format(days[6], 'MMM d, yyyy')}` : format(cursor, 'MMMM yyyy');
  const step = (n: number) => setCursor((c) => (mode === 'week' ? addWeeks(c, n) : addMonths(c, n)));

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-3 flex items-center gap-2">
          <button className="btn btn-secondary btn-sm" onClick={() => setCursor(new Date())}>
            Today
          </button>
          <button className="icon-btn" onClick={() => step(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button className="icon-btn" onClick={() => step(1)}>
            <ChevronRight size={16} />
          </button>
          <h2 className="text-[16px] font-semibold">{title}</h2>
          <div className="flex-1" />
          <div className="flex rounded-md border border-line p-0.5 text-xs">
            {(['month', 'week'] as const).map((m) => (
              <button key={m} onClick={() => setConfig({ calendarMode: m })} className={cn('rounded px-2.5 py-1 capitalize', mode === m ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
                {m}
              </button>
            ))}
          </div>
          <button className="icon-btn" onClick={() => setPanel(!panel)} title="Unscheduled tasks">
            {panel ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
        </div>
        <div className="grid grid-cols-7 border-b border-line text-[11px] font-semibold tracking-wide text-fg-faint uppercase">
          {days.slice(0, 7).map((d) => (
            <div key={d.toISOString()} className="px-2 py-1.5">
              {format(d, 'EEE')}
            </div>
          ))}
        </div>
        <div
          className={cn('grid min-h-0 flex-1 grid-cols-7 overflow-y-auto border-l border-line', mode === 'month' ? 'auto-rows-fr' : 'grid-rows-1')}
        >
          {days.map((d) => {
            const key = d.toISOString();
            const items = scheduled.filter((t) => onDay(t, d, mode === 'week'));
            const max = mode === 'month' ? 3 : 50;
            return (
              <div
                key={key}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(key);
                }}
                onDragLeave={() => setDragOver((k) => (k === key ? null : k))}
                onDrop={(e) => drop(e, d)}
                onDoubleClick={() => openCreateTask({ dueDate: atDueTime(d).toISOString() })}
                className={cn(
                  'group flex min-h-[110px] flex-col gap-1 border-r border-b border-line p-1.5',
                  mode === 'month' && !isSameMonth(d, cursor) && 'bg-subtle/70',
                  dragOver === key && 'bg-primary-soft',
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      'flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px]',
                      isToday(d) ? 'bg-primary font-semibold text-white' : mode === 'month' && !isSameMonth(d, cursor) ? 'text-fg-faint' : 'text-fg-muted',
                    )}
                  >
                    {format(d, mode === 'week' ? 'EEE d' : 'd')}
                  </span>
                  <button
                    className="icon-btn h-5 w-5 opacity-0 group-hover:opacity-100"
                    onClick={() => openCreateTask({ dueDate: atDueTime(d).toISOString() })}
                  >
                    <Plus size={12} />
                  </button>
                </div>
                {items.slice(0, max).map((t) => (
                  <Chip key={t.id} task={t} day={d} compact={mode === 'month'} />
                ))}
                {items.length > max && (
                  <Popover
                    render={() => (
                      <div className="menu w-[260px] space-y-1 p-2">
                        <div className="menu-label px-0">{format(d, 'EEEE, MMM d')}</div>
                        {items.map((t) => (
                          <Chip key={t.id} task={t} day={d} />
                        ))}
                      </div>
                    )}
                  >
                    <button className="rounded px-1 text-left text-[11px] font-medium text-fg-muted hover:bg-hover">+{items.length - max} more</button>
                  </Popover>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {panel && (
        <aside className="flex w-[260px] shrink-0 flex-col border-l border-line bg-subtle">
          <div className="flex h-11 items-center gap-2 border-b border-line px-3 text-[13px] font-semibold">
            <CalendarX2 size={15} className="text-fg-muted" /> Unscheduled
            <span className="text-xs font-normal text-fg-faint">{unscheduled.length}</span>
          </div>
          <p className="px-3 pt-2 text-[11px] text-fg-faint">Drag a task onto the calendar to set its due date.</p>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {unscheduled.map((t) => (
              <div
                key={t.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/task', t.id)}
                onClick={() => openTask(t.id)}
                className="flex cursor-grab items-center gap-2 rounded-md border border-line bg-surface px-2 py-1.5 text-[12px] hover:border-line-strong"
              >
                <StatusDot color={t.status.color} />
                <span className="truncate">{t.name}</span>
              </div>
            ))}
            {!unscheduled.length && <div className="py-6 text-center text-xs text-fg-faint">Everything is scheduled 🎉</div>}
          </div>
        </aside>
      )}
    </div>
  );
}

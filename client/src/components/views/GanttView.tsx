import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, isWeekend, startOfDay, startOfWeek } from 'date-fns';
import { ChevronDown, ChevronRight, Crosshair } from 'lucide-react';
import { taskActions, useWorkspace } from '../../lib/hooks';
import type { Task, ViewConfig } from '../../lib/types';
import { arrangeSubtasks, sortTasks } from '../../lib/taskView';
import { atDueTime, cn, isDone } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { AvatarGroup } from '../ui/Avatar';
import { StatusDot } from '../ui/misc';
import { StatusControl } from '../task/controls';

const ROW = 36;
const HEADER = 52;
const LEFT = 320;
const ZOOM = { day: 40, week: 18, month: 6 } as const;

interface DragState {
  id: string;
  mode: 'move' | 'start' | 'end';
  x0: number;
  start: Date;
  due: Date;
  delta: number;
}

export function GanttView({ all, visible, config, setConfig }: { all: Task[]; visible: Task[]; config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void }) {
  const wd = useWorkspace();
  const zoom = config.ganttZoom ?? 'day';
  const dayW = ZOOM[zoom];
  const openTask = useUI((s) => s.openTask);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const rows = useMemo(() => {
    const { roots, children } = arrangeSubtasks(all, visible, 'expanded');
    const sorted = sortTasks(roots, config.sort ?? { field: 'startDate', dir: 'asc' });
    const out: { task: Task; depth: number; hasKids: boolean }[] = [];
    for (const t of sorted) {
      const kids = children.get(t.id) ?? [];
      out.push({ task: t, depth: 0, hasKids: kids.length > 0 });
      if (!collapsed.has(t.id)) for (const k of sortTasks(kids, { field: 'startDate', dir: 'asc' })) out.push({ task: k, depth: 1, hasKids: false });
    }
    return out;
  }, [all, visible, config.sort, collapsed]);

  const range = useMemo(() => {
    const today = startOfDay(new Date());
    let min = addDays(today, -14);
    let max = addDays(today, zoom === 'month' ? 180 : 60);
    for (const { task } of rows) {
      for (const d of [task.startDate, task.dueDate]) {
        if (!d) continue;
        const x = startOfDay(new Date(d));
        if (x < min) min = addDays(x, -7);
        if (x > max) max = addDays(x, 14);
      }
    }
    const start = startOfWeek(min, { weekStartsOn: 1 });
    return { start, days: eachDayOfInterval({ start, end: max }) };
  }, [rows, zoom]);

  const width = range.days.length * dayW;
  const xOf = (d: Date) => differenceInCalendarDays(startOfDay(d), range.start) * dayW;

  const scrollToToday = () => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, xOf(new Date()) - (el.clientWidth - LEFT) / 3);
  };
  useEffect(scrollToToday, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drag handling
  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => setDrag((d) => (d ? { ...d, delta: Math.round((e.clientX - d.x0) / dayW) } : d));
    const up = () => {
      setDrag((d) => {
        if (d && d.delta) {
          const task = all.find((t) => t.id === d.id);
          if (task) {
            const { start, due } = applyDelta(d);
            taskActions.update(task, { startDate: atDueTime(start).toISOString(), dueDate: atDueTime(due).toISOString() });
          }
        }
        return null;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [drag?.id, dayW, all]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyDelta = (d: DragState) => {
    let start = d.start;
    let due = d.due;
    if (d.mode === 'move') {
      start = addDays(start, d.delta);
      due = addDays(due, d.delta);
    } else if (d.mode === 'start') {
      start = addDays(start, d.delta);
      if (start > due) start = due;
    } else {
      due = addDays(due, d.delta);
      if (due < start) due = start;
    }
    return { start, due };
  };

  const barFor = (task: Task) => {
    if (drag?.id === task.id) return applyDelta(drag);
    if (!task.dueDate && !task.startDate) return null;
    const due = new Date(task.dueDate ?? task.startDate!);
    const start = task.startDate ? new Date(task.startDate) : due;
    return { start: start <= due ? start : due, due };
  };

  const rowIndex = new Map(rows.map((r, i) => [r.task.id, i]));
  const arrows = rows.flatMap(({ task }) =>
    task.waitingOn
      .filter((id) => rowIndex.has(id))
      .map((id) => {
        const blocker = rows[rowIndex.get(id)!].task;
        const a = barFor(blocker);
        const b = barFor(task);
        if (!a || !b) return null;
        const x1 = xOf(a.due) + dayW;
        const y1 = rowIndex.get(id)! * ROW + ROW / 2;
        const x2 = xOf(b.start);
        const y2 = rowIndex.get(task.id)! * ROW + ROW / 2;
        const mid = Math.max(x1 + 10, Math.min(x2 - 10, x1 + 10));
        return { key: `${id}-${task.id}`, d: `M${x1},${y1} H${mid} V${y2} H${x2 - 4}`, late: x2 < x1 };
      })
      .filter(Boolean),
  ) as { key: string; d: string; late: boolean }[];

  const today = xOf(new Date());
  const months = useMemo(() => {
    const out: { label: string; x: number; w: number }[] = [];
    for (const d of range.days) {
      const label = format(d, zoom === 'month' ? 'MMM yyyy' : 'MMMM yyyy');
      const last = out[out.length - 1];
      if (last?.label === label) last.w += dayW;
      else out.push({ label, x: xOf(d), w: dayW });
    }
    return out;
  }, [range, dayW, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <button className="btn btn-secondary btn-sm" onClick={scrollToToday}>
          <Crosshair size={13} /> Today
        </button>
        <div className="flex rounded-md border border-line p-0.5 text-xs">
          {(['day', 'week', 'month'] as const).map((z) => (
            <button key={z} onClick={() => setConfig({ ganttZoom: z })} className={cn('rounded px-2.5 py-1 capitalize', zoom === z ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
              {z}
            </button>
          ))}
        </div>
        <span className="ml-2 text-xs text-fg-faint">Drag bars to reschedule · drag edges to change start/due dates</span>
      </div>
      <div ref={scroller} className={cn('relative min-h-0 flex-1 overflow-auto', drag && 'cursor-grabbing select-none')}>
        <div className="relative" style={{ width: LEFT + width, minHeight: '100%' }}>
          {/* Header */}
          <div className="sticky top-0 z-20 flex border-b border-line bg-app" style={{ height: HEADER }}>
            <div className="sticky left-0 z-10 flex items-end border-r border-line bg-app px-3 pb-2 text-[11px] font-semibold tracking-wide text-fg-faint uppercase" style={{ width: LEFT }}>
              Task name
            </div>
            <div className="relative" style={{ width }}>
              {months.map((m) => (
                <div key={m.label + m.x} className="absolute top-0 h-6 truncate border-l border-line px-2 text-[11px] leading-6 font-semibold text-fg-muted" style={{ left: m.x, width: m.w }}>
                  {m.label}
                </div>
              ))}
              {range.days.map((d, i) => {
                const show = zoom === 'day' || (zoom === 'week' && d.getDay() === 1) || (zoom === 'month' && d.getDate() === 1);
                return show ? (
                  <div
                    key={i}
                    className={cn('absolute top-6 h-[26px] border-l border-line text-center text-[10px] leading-[26px]', isSameDayToday(d) ? 'font-bold text-primary' : 'text-fg-faint')}
                    style={{ left: i * dayW, width: zoom === 'day' ? dayW : zoom === 'week' ? dayW * 7 : dayW * 30 }}
                  >
                    {zoom === 'day' ? format(d, 'EEEEE d') : zoom === 'week' ? format(d, 'MMM d') : format(d, 'MMM')}
                  </div>
                ) : null;
              })}
            </div>
          </div>

          {/* Background grid */}
          <div className="pointer-events-none absolute" style={{ left: LEFT, top: HEADER, width, height: Math.max(rows.length * ROW, 400) }}>
            {zoom === 'day' &&
              range.days.map((d, i) => (isWeekend(d) ? <div key={i} className="absolute top-0 h-full bg-hover/60" style={{ left: i * dayW, width: dayW }} /> : null))}
            <div className="absolute top-0 z-10 h-full w-0.5 bg-primary/70" style={{ left: today + dayW / 2 }}>
              <span className="absolute -top-0 -left-[3px] h-2 w-2 rounded-full bg-primary" />
            </div>
            <svg className="absolute inset-0 overflow-visible" width={width} height={rows.length * ROW}>
              <defs>
                <marker id="arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" fill="#9AA1AC" />
                </marker>
              </defs>
              {arrows.map((a) => (
                <path key={a.key} d={a.d} fill="none" stroke={a.late ? '#E44C4C' : '#9AA1AC'} strokeWidth="1.5" markerEnd="url(#arrow)" />
              ))}
            </svg>
          </div>

          {/* Rows */}
          {rows.map(({ task, depth, hasKids }) => {
            const bar = barFor(task);
            const done = isDone(task.status.type);
            return (
              <div key={task.id} className="group flex border-b border-line/60 hover:bg-hover/40" style={{ height: ROW }}>
                <div className="sticky left-0 z-10 flex items-center gap-1.5 border-r border-line bg-app pr-2 group-hover:bg-hover" style={{ width: LEFT, paddingLeft: 10 + depth * 20 }}>
                  <span className="flex w-4 justify-center">
                    {hasKids && (
                      <button
                        className="text-fg-faint hover:text-fg"
                        onClick={() =>
                          setCollapsed((s) => {
                            const n = new Set(s);
                            if (n.has(task.id)) n.delete(task.id);
                            else n.add(task.id);
                            return n;
                          })
                        }
                      >
                        {collapsed.has(task.id) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      </button>
                    )}
                  </span>
                  <StatusControl task={task} variant="dot" />
                  <button onClick={() => openTask(task.id)} className={cn('truncate text-left text-[13px] hover:text-primary', done && 'text-fg-muted line-through')}>
                    {task.name}
                  </button>
                </div>
                <div className="relative" style={{ width }}>
                  {bar && wd?.typeMap.get(task.typeId ?? '')?.milestone ? (
                    <div
                      className="absolute top-1/2 flex -translate-y-1/2 items-center"
                      style={{ left: xOf(bar.due) + dayW / 2 - 8 }}
                      title={`Milestone: ${task.name}\n${format(bar.due, 'MMM d')}`}
                      onDoubleClick={() => openTask(task.id)}
                    >
                      <span className="h-4 w-4 rotate-45 rounded-[3px] shadow-sm" style={{ background: task.status.color, opacity: done ? 0.6 : 1 }} />
                      <span className="ml-2 text-[11px] font-medium whitespace-nowrap text-fg-muted">{task.name}</span>
                    </div>
                  ) : bar ? (
                    <div
                      className={cn('absolute top-1.5 flex items-center rounded-md text-[11px] font-medium text-white shadow-sm', drag?.id === task.id ? 'cursor-grabbing ring-2 ring-primary/40' : 'cursor-grab')}
                      style={{
                        left: xOf(bar.start),
                        width: Math.max(dayW, (differenceInCalendarDays(startOfDay(bar.due), startOfDay(bar.start)) + 1) * dayW),
                        height: ROW - 12,
                        background: task.status.color,
                        opacity: done ? 0.6 : 1,
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setDrag({ id: task.id, mode: 'move', x0: e.clientX, start: bar.start, due: bar.due, delta: 0 });
                      }}
                      onDoubleClick={() => openTask(task.id)}
                      title={`${task.name}\n${format(bar.start, 'MMM d')} → ${format(bar.due, 'MMM d')}`}
                    >
                      <span
                        className="absolute top-0 left-0 h-full w-2 cursor-ew-resize rounded-l-md hover:bg-black/20"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDrag({ id: task.id, mode: 'start', x0: e.clientX, start: bar.start, due: bar.due, delta: 0 });
                        }}
                      />
                      <span className="pointer-events-none truncate px-2.5">{dayW * 3 > 60 || zoom === 'day' ? task.name : ''}</span>
                      <span
                        className="absolute top-0 right-0 h-full w-2 cursor-ew-resize rounded-r-md hover:bg-black/20"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDrag({ id: task.id, mode: 'end', x0: e.clientX, start: bar.start, due: bar.due, delta: 0 });
                        }}
                      />
                      <span className="pointer-events-none absolute left-full ml-2 flex items-center gap-1 whitespace-nowrap">
                        <AvatarGroup users={task.assignees} size="xs" max={2} />
                      </span>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        const s = new Date();
                        taskActions.update(task, { startDate: atDueTime(s).toISOString(), dueDate: atDueTime(addDays(s, 2)).toISOString() });
                      }}
                      className="absolute top-1.5 hidden h-6 items-center gap-1 rounded-md border border-dashed border-line-strong px-2 text-[11px] text-fg-faint group-hover:flex"
                      style={{ left: today }}
                    >
                      <StatusDot color={task.status.color} size={9} /> Schedule
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {!rows.length && <div className="py-16 text-center text-[13px] text-fg-muted">No tasks to show.</div>}
        </div>
      </div>
    </div>
  );
}

function isSameDayToday(d: Date) {
  return differenceInCalendarDays(d, new Date()) === 0;
}

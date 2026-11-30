/* Activity, Team, Timeline, Mind map and Embed views. */
import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, isWeekend, startOfDay, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight, ExternalLink, Globe, Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { taskActions, useWorkspace } from '../../lib/hooks';
import type { Activity, Location, Task, ViewConfig } from '../../lib/types';
import { cn, isDone, isOverdue } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { StatusDot } from '../ui/misc';
import { promptDialog } from '../ui/Modal';
import { activityText } from '../task/ActivityPanel';

/* ----------------------------- Activity ----------------------------- */

type FeedItem = Activity & { task: { id: string; name: string; seq: number; status: { color: string; type: string } } };

export function ActivityView({ loc }: { loc: Location }) {
  const openTask = useUI((s) => s.openTask);
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['activity', loc.type, loc.id],
    queryFn: ({ pageParam }) => api.get<FeedItem[]>(`/activity?scopeType=${loc.type}&scopeId=${loc.id}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => (last.length === 80 ? last[last.length - 1].createdAt : undefined),
  });
  const items = data?.pages.flat() ?? [];
  const days: { day: string; items: FeedItem[] }[] = [];
  for (const a of items) {
    const d = format(new Date(a.createdAt), 'EEEE, MMMM d');
    if (days[days.length - 1]?.day !== d) days.push({ day: d, items: [] });
    days[days.length - 1].items.push(a);
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[760px] px-6 py-6">
        {!items.length && <div className="py-16 text-center text-[13px] text-fg-muted">No activity yet.</div>}
        {days.map((g) => (
          <div key={g.day} className="mb-6">
            <div className="mb-2 text-xs font-semibold text-fg-muted">{g.day}</div>
            <div className="card divide-y divide-line">
              {g.items.map((a) => (
                <div key={a.id} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
                  <Avatar user={a.user} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div>
                      <b className="font-semibold">{a.user.name}</b> <span className="text-fg-muted">{activityText(a)}</span>
                    </div>
                    <button onClick={() => openTask(a.task.id)} className="mt-0.5 flex max-w-full items-center gap-1.5 text-xs text-fg-muted hover:text-primary">
                      <StatusDot color={a.task.status.color} done={isDone(a.task.status.type)} size={9} />
                      <span className="truncate">{a.task.name}</span>
                    </button>
                  </div>
                  <span className="shrink-0 text-[11px] text-fg-faint">{format(new Date(a.createdAt), 'HH:mm')}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
        {hasNextPage && (
          <div className="text-center">
            <button className="btn btn-secondary btn-sm" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
              Load older activity
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------- Team ----------------------------- */

export function TeamView({ visible }: { visible: Task[] }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const people = [...wd.members.filter((m) => m.role !== 'guest' || visible.some((t) => t.assignees.some((a) => a.id === m.id))), null];
  const cards = people
    .map((m) => {
      const mine = visible.filter((t) => (m ? t.assignees.some((a) => a.id === m.id) : !t.assignees.length));
      const open = mine.filter((t) => !isDone(t.status.type));
      return {
        m,
        active: open.filter((t) => t.status.type === 'active'),
        todo: open.filter((t) => t.status.type === 'open'),
        overdue: open.filter((t) => isOverdue(t)),
        doneWeek: mine.filter((t) => isDone(t.status.type) && t.closedAt && new Date(t.closedAt) >= weekStart),
        total: mine.length,
      };
    })
    .filter((c) => c.total > 0 || c.m);
  const Row = ({ t }: { t: Task }) => (
    <button onClick={() => openTask(t.id)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[13px] hover:bg-hover">
      <StatusDot color={t.status.color} done={isDone(t.status.type)} size={10} />
      <span className="flex-1 truncate">{t.name}</span>
      {isOverdue(t) && <span className="text-[10px] font-semibold text-[#E44C4C]">overdue</span>}
    </button>
  );
  return (
    <div className="h-full overflow-auto p-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
        {cards.map(({ m, active, todo, overdue, doneWeek }) => (
          <div key={m?.id ?? 'none'} className="card flex max-h-[460px] flex-col">
            <div className="flex items-center gap-3 border-b border-line p-3">
              {m ? <Avatar user={m} size="lg" /> : <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-line-strong text-fg-faint">?</span>}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold">{m?.name ?? 'Unassigned'}</div>
                <div className="truncate text-xs text-fg-muted">{m?.title || m?.role || 'No one owns these yet'}</div>
              </div>
            </div>
            <div className="grid grid-cols-4 border-b border-line text-center">
              {[
                ['In progress', active.length, '#5F55EE'],
                ['To do', todo.length, '#87909E'],
                ['Overdue', overdue.length, '#E44C4C'],
                ['Done this wk', doneWeek.length, '#00B884'],
              ].map(([l, n, c]) => (
                <div key={l as string} className="py-2">
                  <div className="text-[17px] font-bold" style={{ color: n ? (c as string) : undefined }}>
                    {n as number}
                  </div>
                  <div className="text-[10px] text-fg-muted">{l as string}</div>
                </div>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {active.length > 0 && <div className="menu-label">In progress</div>}
              {active.map((t) => (
                <Row key={t.id} t={t} />
              ))}
              {todo.length > 0 && <div className="menu-label">Up next</div>}
              {todo.slice(0, 8).map((t) => (
                <Row key={t.id} t={t} />
              ))}
              {todo.length > 8 && <div className="px-2 text-xs text-fg-faint">+{todo.length - 8} more</div>}
              {!active.length && !todo.length && <div className="py-6 text-center text-xs text-fg-faint">Nothing open 🎉</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ----------------------------- Timeline ----------------------------- */

/** Bars per person over a scrollable date window (Gantt is per task; Timeline is per lane). */
export function TimelineView({ visible }: { visible: Task[] }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const [start, setStart] = useState(() => addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -7));
  const days = eachDayOfInterval({ start, end: addDays(start, 41) });
  const W = 36;
  const LANE = 220;
  const dated = visible.filter((t) => t.dueDate || t.startDate);
  const lanes = useMemo(() => {
    const out: { key: string; label: string; user?: (typeof wd.members)[number]; rows: Task[][] }[] = [];
    const people = [...wd.members.map((m) => ({ key: m.id, label: m.name, user: m })), { key: 'none', label: 'Unassigned', user: undefined }];
    for (const p of people) {
      const tasks = dated
        .filter((t) => (p.user ? t.assignees.some((a) => a.id === p.user!.id) : !t.assignees.length))
        .sort((a, b) => new Date(a.startDate ?? a.dueDate!).getTime() - new Date(b.startDate ?? b.dueDate!).getTime());
      if (!tasks.length) continue;
      // Pack bars into rows so they don't overlap.
      const rows: Task[][] = [];
      for (const t of tasks) {
        const s = startOfDay(new Date(t.startDate ?? t.dueDate!)).getTime();
        const row = rows.find((r) => {
          const last = r[r.length - 1];
          return startOfDay(new Date(last.dueDate ?? last.startDate!)).getTime() < s;
        });
        if (row) row.push(t);
        else rows.push([t]);
      }
      out.push({ ...p, rows });
    }
    return out;
  }, [dated, wd.members]);
  const x = (d: Date) => differenceInCalendarDays(startOfDay(d), start) * W;
  const today = x(new Date());
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
        <button className="icon-btn" onClick={() => setStart(addDays(start, -14))}>
          <ChevronLeft size={15} />
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setStart(addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -7))}>
          Today
        </button>
        <button className="icon-btn" onClick={() => setStart(addDays(start, 14))}>
          <ChevronRight size={15} />
        </button>
        <span className="text-[13px] font-medium">
          {format(start, 'MMM d')} – {format(addDays(start, 41), 'MMM d, yyyy')}
        </span>
        <span className="ml-auto text-xs text-fg-faint">{visible.length - dated.length} task(s) without dates aren’t shown</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div style={{ width: LANE + days.length * W }} className="relative">
          <div className="sticky top-0 z-20 flex h-8 border-b border-line bg-app">
            <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-app" style={{ width: LANE }} />
            {days.map((d) => (
              <div key={d.toISOString()} className={cn('shrink-0 border-r border-line/60 text-center text-[10px] leading-8', isWeekend(d) ? 'text-fg-faint' : 'text-fg-muted')} style={{ width: W }}>
                {d.getDate() === 1 || d.getDay() === 1 ? format(d, d.getDate() === 1 ? 'MMM d' : 'd') : format(d, 'd')}
              </div>
            ))}
          </div>
          {lanes.map((lane) => (
            <div key={lane.key} className="flex border-b border-line">
              <div className="sticky left-0 z-10 flex shrink-0 items-start gap-2 border-r border-line bg-app px-3 py-2" style={{ width: LANE }}>
                {lane.user ? <Avatar user={lane.user} size="sm" /> : <span className="h-6 w-6 rounded-full border border-dashed border-line-strong" />}
                <span className="truncate pt-0.5 text-[13px] font-medium">{lane.label}</span>
              </div>
              <div className="relative flex-1 py-1" style={{ height: lane.rows.length * 30 + 8 }}>
                {today >= 0 && <div className="absolute top-0 bottom-0 w-0.5 bg-primary/50" style={{ left: today + W / 2 }} />}
                {lane.rows.map((row, ri) =>
                  row.map((t) => {
                    const s = new Date(t.startDate ?? t.dueDate!);
                    const e = new Date(t.dueDate ?? t.startDate!);
                    const left = x(s);
                    const width = Math.max(W, (differenceInCalendarDays(startOfDay(e), startOfDay(s)) + 1) * W);
                    return (
                      <button
                        key={t.id}
                        onClick={() => openTask(t.id)}
                        title={`${t.name}\n${format(s, 'MMM d')} → ${format(e, 'MMM d')}`}
                        className="absolute flex h-6 items-center truncate rounded-md px-2 text-[11px] font-medium text-white shadow-sm hover:brightness-110"
                        style={{ left, width, top: 4 + ri * 30, background: t.status.color, opacity: isDone(t.status.type) ? 0.55 : 1 }}
                      >
                        {t.name}
                      </button>
                    );
                  }),
                )}
              </div>
            </div>
          ))}
          {!lanes.length && <div className="py-16 text-center text-[13px] text-fg-muted">Add start or due dates to see tasks on the timeline.</div>}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- Mind map ----------------------------- */

interface Node {
  task?: Task;
  label: string;
  children: Node[];
}

export function MindMapView({ loc, all, visible }: { loc: Location; all: Task[]; visible: Task[] }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const { name } = wd.locationName(loc);
  const ids = new Set(visible.map((t) => t.id));
  const kids = (id: string) => all.filter((t) => t.parentId === id && ids.has(t.id));
  const build = (t: Task, depth: number): Node => ({ task: t, label: t.name, children: depth > 4 ? [] : kids(t.id).map((k) => build(k, depth + 1)) });
  const root: Node = { label: name, children: visible.filter((t) => !t.parentId || !ids.has(t.parentId)).map((t) => build(t, 0)) };
  const listForNew = loc.type === 'list' ? loc.id : wd.listsInLocation(loc)[0]?.id;

  // Layout: tidy tree, left → right.
  const COL = 260;
  const ROWH = 40;
  type Placed = { node: Node; x: number; y: number; parent?: Placed };
  const placed: Placed[] = [];
  let row = 0;
  const place = (n: Node, depth: number, parent?: Placed): Placed => {
    const p: Placed = { node: n, x: depth * COL, y: 0, parent };
    if (!n.children.length) p.y = row++ * ROWH;
    else {
      const cs = n.children.map((c) => place(c, depth + 1, p));
      p.y = (cs[0].y + cs[cs.length - 1].y) / 2;
    }
    placed.push(p);
    return p;
  };
  place(root, 0);
  const height = Math.max(row, 1) * ROWH + 40;
  const width = (Math.max(...placed.map((p) => p.x)) || 0) + COL + 40;
  const addChild = async (parent?: Task) => {
    const n = await promptDialog({ title: parent ? `New subtask of “${parent.name}”` : 'New task', placeholder: 'Task name', confirmText: 'Add' });
    if (!n) return;
    if (parent) await taskActions.create({ parentId: parent.id, name: n });
    else if (listForNew) await taskActions.create({ listId: listForNew, name: n });
  };
  return (
    <div className="h-full overflow-auto bg-subtle/40">
      <div className="relative m-6" style={{ width, height }}>
        <svg className="pointer-events-none absolute inset-0" width={width} height={height}>
          {placed
            .filter((p) => p.parent)
            .map((p, i) => {
              const a = p.parent!;
              const x1 = a.x + 200;
              const y1 = a.y + 16;
              const x2 = p.x;
              const y2 = p.y + 16;
              const mx = (x1 + x2) / 2;
              return <path key={i} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke="var(--line-strong)" strokeWidth={1.5} />;
            })}
        </svg>
        {placed.map((p, i) => {
          const t = p.node.task;
          return (
            <div key={i} className="group absolute flex items-center" style={{ left: p.x, top: p.y }}>
              <button
                onClick={() => (t ? openTask(t.id) : undefined)}
                className={cn(
                  'flex h-8 w-[200px] items-center gap-2 rounded-lg border px-2.5 text-left text-[13px] shadow-sm',
                  t ? 'border-line bg-surface hover:border-primary/50' : 'border-primary bg-primary font-semibold text-white',
                )}
              >
                {t && <StatusDot color={t.status.color} done={isDone(t.status.type)} size={10} />}
                <span className={cn('truncate', t && isDone(t.status.type) && 'text-fg-muted line-through')}>{p.node.label}</span>
              </button>
              <button className="icon-btn ml-1 h-6 w-6 opacity-0 group-hover:opacity-100" title="Add child" onClick={() => addChild(t)}>
                <Plus size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ----------------------------- Embed ----------------------------- */

export function EmbedView({ config, setConfig }: { config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void }) {
  const [url, setUrl] = useState(config.embedUrl ?? '');
  const valid = /^https:\/\//i.test(config.embedUrl ?? '');
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <Globe size={14} className="text-fg-muted" />
        <input
          className="input h-8 flex-1"
          placeholder="Paste a link (https://…) to a Figma file, Google Doc, Loom, website…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && setConfig({ embedUrl: url.trim() })}
        />
        <button className="btn btn-primary btn-sm" onClick={() => setConfig({ embedUrl: url.trim() })}>
          Embed
        </button>
        {valid && (
          <a className="btn btn-ghost btn-sm" href={config.embedUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={13} /> Open
          </a>
        )}
      </div>
      {valid ? (
        <iframe
          title="Embedded page"
          src={config.embedUrl}
          className="min-h-0 w-full flex-1 border-0 bg-white"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="py-20 text-center text-[13px] text-fg-muted">
          {config.embedUrl ? 'Only https:// links can be embedded.' : 'Embed any web page next to your tasks.'}
          <div className="mt-1 text-xs text-fg-faint">Some sites block embedding; use their “embed” or “share” link if the page stays blank.</div>
        </div>
      )}
    </div>
  );
}


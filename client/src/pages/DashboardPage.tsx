import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, startOfDay, startOfWeek } from 'date-fns';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  GripVertical,
  Hash,
  LayoutDashboard,
  LineChart,
  ListChecks,
  MoreHorizontal,
  PieChart as PieIcon,
  Plus,
  StickyNote,
  Trash2,
  Pencil,
  Flag,
  Maximize2,
  Filter,
  Folder,
  TrendingDown,
  Gauge,
  Layers,
  Sigma,
  Target,
  Globe,
  Timer,
  RotateCw,
  Hourglass,
  TrendingUp,
} from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useTasks, useWorkspace } from '../lib/hooks';
import type { Dashboard, Task, TimeEntry, Widget } from '../lib/types';
import { PRIORITIES, cn, dueLabel, dueTone, formatDuration, isDone, isOverdue, orderBetween } from '../lib/utils';
import { useUI } from '../store/ui';
import { MenuItem, Popover } from '../components/ui/Popover';
import { Modal, ModalHeader, confirmDialog, promptDialog } from '../components/ui/Modal';
import { PageLoader, PriorityFlag, SpaceIcon, StatusDot } from '../components/ui/misc';
import { ListPicker } from '../components/task/pickers';

const WIDGET_TYPES = [
  { type: 'stat', title: 'Number', hint: 'A single key metric', icon: <Hash size={18} />, size: 3, config: { metric: 'open' } },
  { type: 'status_pie', title: 'Status breakdown', hint: 'Pie chart of tasks by status', icon: <PieIcon size={18} />, size: 4, config: {} },
  { type: 'assignee_bar', title: 'Workload by assignee', hint: 'Open tasks per person', icon: <BarChart3 size={18} />, size: 6, config: {} },
  { type: 'priority_bar', title: 'Priority breakdown', hint: 'Open tasks by priority', icon: <Flag size={18} />, size: 4, config: {} },
  { type: 'list_bar', title: 'Tasks by List', hint: 'Compare Lists side by side', icon: <BarChart3 size={18} />, size: 6, config: {} },
  { type: 'completed_line', title: 'Completed over time', hint: 'Tasks closed in the last 14 days', icon: <LineChart size={18} />, size: 6, config: {} },
  { type: 'task_list', title: 'Task list', hint: 'Overdue, due soon or recent tasks', icon: <ListChecks size={18} />, size: 6, config: { filter: 'overdue' } },
  { type: 'time_bar', title: 'Time tracked', hint: 'Hours per person this week', icon: <Clock size={18} />, size: 6, config: {} },
  { type: 'notes', title: 'Notes', hint: 'Free text for context', icon: <StickyNote size={18} />, size: 4, config: { text: '' } },
  { type: 'burndown', title: 'Sprint burndown', hint: 'Remaining points in a sprint vs ideal', icon: <TrendingDown size={18} />, size: 6, config: {} },
  { type: 'velocity', title: 'Velocity', hint: 'Points completed per sprint', icon: <Gauge size={18} />, size: 6, config: {} },
  { type: 'cumulative_flow', title: 'Cumulative flow', hint: 'To do / in progress / done over 30 days', icon: <Layers size={18} />, size: 6, config: {} },
  { type: 'calculation', title: 'Calculation', hint: 'Sum or average of points, estimates or a number field', icon: <Sigma size={18} />, size: 3, config: { op: 'sum', field: 'points' } },
  { type: 'goals', title: 'Goals', hint: 'Progress of your Goals', icon: <Target size={18} />, size: 6, config: {} },
  { type: 'embed', title: 'Embed', hint: 'Any web page (https)', icon: <Globe size={18} />, size: 6, config: { url: '' } },
  { type: 'time_in_status', title: 'Time in status', hint: 'Average time tasks spend in each status', icon: <Timer size={18} />, size: 6, config: {} },
  { type: 'cycle_time', title: 'Cycle time', hint: 'From first “in progress” to done', icon: <RotateCw size={18} />, size: 6, config: {} },
  { type: 'lead_time', title: 'Lead time', hint: 'From created to done', icon: <Hourglass size={18} />, size: 6, config: {} },
  { type: 'burnup', title: 'Burnup', hint: 'Total scope vs completed, last 30 days', icon: <TrendingUp size={18} />, size: 6, config: {} },
];
const METRICS: Record<string, { label: string; color: string; icon: React.ReactNode; fn: (t: Task[]) => number }> = {
  total: { label: 'Total tasks', color: '#7B68EE', icon: <ListChecks size={18} />, fn: (t) => t.length },
  open: { label: 'Open', color: '#0AB4FF', icon: <ListChecks size={18} />, fn: (t) => t.filter((x) => !isDone(x.status.type)).length },
  active: { label: 'In progress', color: '#5F55EE', icon: <Clock size={18} />, fn: (t) => t.filter((x) => x.status.type === 'active').length },
  done: { label: 'Completed', color: '#00B884', icon: <CheckCircle2 size={18} />, fn: (t) => t.filter((x) => isDone(x.status.type)).length },
  overdue: { label: 'Overdue', color: '#E44C4C', icon: <AlertCircle size={18} />, fn: (t) => t.filter(isOverdue).length },
  due_today: { label: 'Due today', color: '#E16B16', icon: <Clock size={18} />, fn: (t) => t.filter((x) => x.dueDate && !isDone(x.status.type) && differenceInCalendarDays(new Date(x.dueDate), new Date()) === 0).length },
};

const refresh = (id: string) => queryClient.invalidateQueries({ queryKey: ['dashboard', id] });

export default function DashboardPage() {
  const { id } = useParams();
  const wd = useWorkspace()!;
  const { data: dash, isLoading } = useQuery({ queryKey: ['dashboard', id], queryFn: () => api.get<Dashboard>(`/dashboards/${id}`) });
  const { data: tasks } = useTasks({ type: 'workspace', id: wd.ws.id });
  const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const { data: time } = useQuery({
    queryKey: ['time', 'dashboard', wd.ws.id],
    queryFn: () => api.get<TimeEntry[]>(`/time?workspaceId=${wd.ws.id}&from=${weekStart.toISOString()}&to=${addDays(weekStart, 7).toISOString()}`),
  });
  const [adding, setAdding] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [order, setOrder] = useState<string[] | null>(null);

  if (isLoading || !dash) return <PageLoader />;
  const widgets = dash.widgets ?? [];
  const sorted = order ? (order.map((x) => widgets.find((w) => w.id === x)).filter(Boolean) as Widget[]) : widgets;

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = sorted.map((w) => w.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    setOrder(next);
    const pos = next.indexOf(String(active.id));
    const before = widgets.find((w) => w.id === next[pos - 1])?.order;
    const after = widgets.find((w) => w.id === next[pos + 1])?.order;
    await api.patch(`/widgets/${active.id}`, { order: orderBetween(before, after) });
    await refresh(dash.id);
    setOrder(null);
  };

  const rename = async () => {
    const name = await promptDialog({ title: 'Rename dashboard', defaultValue: dash.name });
    if (!name) return;
    await api.patch(`/dashboards/${dash.id}`, { name });
    refresh(dash.id);
    queryClient.invalidateQueries({ queryKey: ['dashboards'] });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <LayoutDashboard size={18} className="text-fg-muted" />
        <h1 className="text-[16px] font-semibold">{dash.name}</h1>
        <button className="icon-btn" onClick={rename}>
          <Pencil size={13} />
        </button>
        <div className="flex-1" />
        <span className="text-xs text-fg-faint">Drag widgets to rearrange</span>
        <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
          <Plus size={14} /> Add widget
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-subtle">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={sorted.map((w) => w.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-12 gap-4 p-5">
              {sorted.map((w) => (
                <WidgetCard key={w.id} widget={w} dashId={dash.id} tasks={tasks ?? []} time={time ?? []} />
              ))}
              <button
                onClick={() => setAdding(true)}
                className="col-span-12 flex h-24 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line text-[13px] text-fg-faint hover:border-primary/40 hover:text-primary md:col-span-4"
              >
                <Plus size={16} /> Add widget
              </button>
            </div>
          </SortableContext>
        </DndContext>
      </div>
      {adding && (
        <Modal open onClose={() => setAdding(false)} width={640}>
          <ModalHeader title="Add widget" onClose={() => setAdding(false)} />
          <div className="grid grid-cols-2 gap-2 p-5 md:grid-cols-3">
            {WIDGET_TYPES.map((t) => (
              <button
                key={t.type}
                onClick={async () => {
                  setAdding(false);
                  try {
                    await api.post(`/dashboards/${dash.id}/widgets`, { type: t.type, title: t.title, size: t.size, config: t.config });
                    refresh(dash.id);
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
                className="flex flex-col items-start gap-2 rounded-xl border border-line p-3 text-left hover:border-primary/50 hover:bg-primary-soft/40"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary">{t.icon}</span>
                <span className="text-[13px] font-semibold">{t.title}</span>
                <span className="text-[11px] text-fg-muted">{t.hint}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function scopeTasks(tasks: Task[], config: Record<string, any>) {
  let out = tasks;
  if (config.listId) out = out.filter((t) => t.listId === config.listId);
  else if (config.spaceId) out = out.filter((t) => t.list.spaceId === config.spaceId);
  return out;
}

function WidgetCard({ widget, dashId, tasks, time }: { widget: Widget; dashId: string; tasks: Task[]; time: TimeEntry[] }) {
  const wd = useWorkspace()!;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: widget.id });
  const scoped = useMemo(() => scopeTasks(tasks, widget.config), [tasks, widget.config]);
  const patch = (body: Partial<Widget>) => api.patch(`/widgets/${widget.id}`, body).then(() => refresh(dashId)).catch((e) => toast.error(errorMessage(e)));
  const scopeLabel = widget.config.listId ? wd.listMap.get(widget.config.listId)?.name : widget.config.spaceId ? wd.spaceMap.get(widget.config.spaceId)?.name : 'All Spaces';
  const span = window.innerWidth < 900 ? 12 : widget.size;

  return (
    <div
      ref={setNodeRef}
      style={{ gridColumn: `span ${span} / span ${span}`, transform: CSS.Translate.toString(transform), transition }}
      className={cn('card group flex flex-col overflow-hidden', widget.type === 'stat' ? 'h-[132px]' : 'h-[330px]', isDragging && 'z-10 opacity-80 shadow-pop')}
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 px-4">
        <span {...attributes} {...listeners} className="-ml-2 cursor-grab text-fg-faint opacity-0 group-hover:opacity-100">
          <GripVertical size={14} />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{widget.title}</h3>
        {!['notes', 'time_bar', 'goals', 'embed'].includes(widget.type) && <span className="hidden truncate text-[11px] text-fg-faint sm:inline">{scopeLabel}</span>}
        <Popover
          placement="bottom-end"
          render={({ close }) => (
            <div className="menu w-[220px]">
              <MenuItem
                icon={<Pencil size={14} />}
                onClick={async () => {
                  close();
                  const title = await promptDialog({ title: 'Rename widget', defaultValue: widget.title });
                  if (title) patch({ title });
                }}
              >
                Rename
              </MenuItem>
              {widget.type === 'stat' && (
                <Popover
                  placement="left-start"
                  render={({ close: c2 }) => (
                    <div className="menu w-[180px]">
                      {Object.entries(METRICS).map(([k, m]) => (
                        <MenuItem key={k} onClick={() => (c2(), close(), patch({ config: { ...widget.config, metric: k }, title: m.label }))}>
                          {m.label}
                        </MenuItem>
                      ))}
                    </div>
                  )}
                >
                  <button className="menu-item">
                    <Hash size={14} className="text-fg-muted" /> Metric
                  </button>
                </Popover>
              )}
              {widget.type === 'task_list' && (
                <Popover
                  placement="left-start"
                  render={({ close: c2 }) => (
                    <div className="menu w-[180px]">
                      {[
                        ['overdue', 'Overdue'],
                        ['due_soon', 'Due in 7 days'],
                        ['recent', 'Recently updated'],
                        ['urgent', 'Urgent & high'],
                      ].map(([k, l]) => (
                        <MenuItem key={k} onClick={() => (c2(), close(), patch({ config: { ...widget.config, filter: k } }))}>
                          {l}
                        </MenuItem>
                      ))}
                    </div>
                  )}
                >
                  <button className="menu-item">
                    <Filter size={14} className="text-fg-muted" /> Show
                  </button>
                </Popover>
              )}
              {widget.type === 'calculation' && (
                <Popover
                  placement="left-start"
                  render={({ close: c2 }) => (
                    <div className="menu w-[220px]">
                      <div className="menu-label">Operation</div>
                      {['sum', 'avg', 'min', 'max', 'count'].map((op) => (
                        <MenuItem key={op} onClick={() => (c2(), close(), patch({ config: { ...widget.config, op } }))} right={widget.config.op === op && <span className="text-primary">✓</span>}>
                          {op === 'avg' ? 'Average' : op[0].toUpperCase() + op.slice(1)}
                        </MenuItem>
                      ))}
                      <div className="menu-label">Of</div>
                      {[['points', 'Sprint points'], ['timeEstimate', 'Time estimate'], ['timeSpent', 'Time tracked'], ...wd.fields.filter((f) => ['number', 'currency', 'rating', 'progress'].includes(f.type)).map((f) => [`cf:${f.id}`, f.name])].map(([k, l]) => (
                        <MenuItem key={k} onClick={() => (c2(), close(), patch({ config: { ...widget.config, field: k } }))} right={widget.config.field === k && <span className="text-primary">✓</span>}>
                          {l}
                        </MenuItem>
                      ))}
                    </div>
                  )}
                >
                  <button className="menu-item">
                    <Sigma size={14} className="text-fg-muted" /> Calculation
                  </button>
                </Popover>
              )}
              {widget.type === 'embed' && (
                <MenuItem
                  icon={<Globe size={14} />}
                  onClick={async () => {
                    close();
                    const url = await promptDialog({ title: 'Embed URL (https://…)', defaultValue: widget.config.url });
                    if (url !== null) patch({ config: { ...widget.config, url: url.trim() } });
                  }}
                >
                  Set URL
                </MenuItem>
              )}
              {!['notes', 'time_bar', 'goals', 'embed'].includes(widget.type) && (
                <Popover
                  placement="left-start"
                  render={({ close: c2 }) => (
                    <div className="flex flex-col gap-1">
                      <div className="menu w-[270px]">
                        <MenuItem onClick={() => (c2(), close(), patch({ config: { ...widget.config, spaceId: null, listId: null } }))}>All Spaces</MenuItem>
                        {wd.spaces.map((s) => (
                          <MenuItem key={s.id} icon={<SpaceIcon name={s.name} color={s.color} size={14} />} onClick={() => (c2(), close(), patch({ config: { ...widget.config, spaceId: s.id, listId: null } }))}>
                            {s.name}
                          </MenuItem>
                        ))}
                      </div>
                      <ListPicker title="Or a single List" value={widget.config.listId} onChange={(listId) => (c2(), close(), patch({ config: { ...widget.config, listId, spaceId: null } }))} />
                    </div>
                  )}
                >
                  <button className="menu-item">
                    <Folder size={14} className="text-fg-muted" /> Data source
                  </button>
                </Popover>
              )}
              <div className="menu-label">Width</div>
              <div className="flex gap-1 px-2 pb-1">
                {[3, 4, 6, 8, 12].map((s) => (
                  <button key={s} onClick={() => (close(), patch({ size: s }))} className={cn('flex-1 rounded border py-1 text-xs', widget.size === s ? 'border-primary bg-primary-soft text-primary' : 'border-line hover:bg-hover')}>
                    {s === 12 ? <Maximize2 size={11} className="mx-auto" /> : `${Math.round((s / 12) * 100)}%`}
                  </button>
                ))}
              </div>
              <div className="menu-sep" />
              <MenuItem
                danger
                icon={<Trash2 size={14} />}
                onClick={async () => {
                  close();
                  if (await confirmDialog({ title: 'Remove widget?', confirmText: 'Remove', danger: true })) api.del(`/widgets/${widget.id}`).then(() => refresh(dashId));
                }}
              >
                Remove
              </MenuItem>
            </div>
          )}
        >
          <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100 has-[[data-open]]:opacity-100" data-keep="">
            <MoreHorizontal size={14} />
          </button>
        </Popover>
      </div>
      <div className="min-h-0 flex-1 px-4 pb-4">
        <WidgetBody widget={widget} tasks={scoped} allTasks={tasks} time={time} onNotes={(text) => patch({ config: { ...widget.config, text } })} />
      </div>
    </div>
  );
}

const tooltipStyle = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12, color: 'var(--fg)' };

function WidgetBody({ widget, tasks, allTasks, time, onNotes }: { widget: Widget; tasks: Task[]; allTasks: Task[]; time: TimeEntry[]; onNotes: (t: string) => void }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const open = tasks.filter((t) => !isDone(t.status.type));
  switch (widget.type) {
    case 'stat': {
      const m = METRICS[widget.config.metric] ?? METRICS.open;
      return (
        <div className="flex h-full items-center gap-4">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl" style={{ background: `${m.color}1a`, color: m.color }}>
            {m.icon}
          </span>
          <span className="text-[34px] leading-none font-bold tracking-tight" style={{ color: m.color }}>
            {m.fn(tasks)}
          </span>
        </div>
      );
    }
    case 'status_pie': {
      const map = new Map<string, { name: string; value: number; color: string }>();
      for (const t of tasks) {
        const k = t.status.name.toLowerCase();
        const e = map.get(k) ?? { name: t.status.name, value: 0, color: t.status.color };
        e.value++;
        map.set(k, e);
      }
      const data = [...map.values()].sort((a, b) => b.value - a.value);
      return (
        <div className="flex h-full items-center gap-3">
          <ResponsiveContainer width="55%" height="100%">
            <PieChart>
              <Pie data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="90%" paddingAngle={2} stroke="none">
                {data.map((d) => (
                  <Cell key={d.name} fill={d.color} />
                ))}
              </Pie>
              <RTooltip contentStyle={tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
          <div className="max-h-full min-w-0 flex-1 space-y-1.5 overflow-y-auto py-1">
            {data.map((d) => (
              <div key={d.name} className="flex items-center gap-2 text-[12px]">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: d.color }} />
                <span className="flex-1 truncate text-fg-muted uppercase">{d.name}</span>
                <span className="font-semibold">{d.value}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'assignee_bar': {
      const data = [
        ...wd.members.map((m) => ({ name: m.name.split(' ')[0], value: open.filter((t) => t.assignees.some((a) => a.id === m.id)).length, color: m.color })),
        { name: 'Unassigned', value: open.filter((t) => !t.assignees.length).length, color: '#87909E' },
      ].filter((d) => d.value);
      return <Bars data={data} />;
    }
    case 'priority_bar': {
      const data = [...PRIORITIES.map((p) => ({ name: p.label, value: open.filter((t) => t.priority === p.value).length, color: p.color })), { name: 'None', value: open.filter((t) => !t.priority).length, color: '#C4C9D1' }];
      return <Bars data={data} />;
    }
    case 'list_bar': {
      const data = wd.lists
        .map((l) => ({ name: l.name, value: open.filter((t) => t.listId === l.id).length, color: l.color || '#7B68EE' }))
        .filter((d) => d.value)
        .sort((a, b) => b.value - a.value)
        .slice(0, 10);
      return <Bars data={data} />;
    }
    case 'completed_line': {
      const days = eachDayOfInterval({ start: addDays(startOfDay(new Date()), -13), end: startOfDay(new Date()) });
      const data = days.map((d) => ({
        name: format(d, 'MMM d'),
        value: tasks.filter((t) => t.closedAt && startOfDay(new Date(t.closedAt)).getTime() === d.getTime()).length,
      }));
      return (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 6, left: -26, bottom: 0 }}>
            <defs>
              <linearGradient id="cl" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7B68EE" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#7B68EE" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} interval={2} />
            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} />
            <RTooltip contentStyle={tooltipStyle} />
            <Area type="monotone" dataKey="value" name="Completed" stroke="#7B68EE" strokeWidth={2} fill="url(#cl)" />
          </AreaChart>
        </ResponsiveContainer>
      );
    }
    case 'burndown': {
      const list = widget.config.listId ? wd.listMap.get(widget.config.listId) : undefined;
      if (!list?.sprintStart) return <Hint text="Choose a sprint List as the data source (… → Data source)." />;
      const s = startOfDay(new Date(list.sprintStart));
      const e = startOfDay(new Date(list.sprintEnd ?? list.sprintStart));
      const top = tasks.filter((t) => !t.parentId);
      const usePts = top.some((t) => t.points);
      const weight = (t: Task) => (usePts ? (t.points ?? 0) : 1);
      const total = top.reduce((n, t) => n + weight(t), 0);
      const days = eachDayOfInterval({ start: s, end: e });
      const today = startOfDay(new Date());
      const data = days.map((d, i) => ({
        name: format(d, 'MMM d'),
        ideal: +(total - (total * i) / Math.max(1, days.length - 1)).toFixed(1),
        remaining: d > today ? null : total - top.filter((t) => t.closedAt && isDone(t.status.type) && startOfDay(new Date(t.closedAt)) <= d).reduce((n, t) => n + weight(t), 0),
      }));
      return (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 6, left: -26, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} />
            <RTooltip contentStyle={tooltipStyle} />
            <Area type="linear" dataKey="ideal" name="Ideal" stroke="#87909E" strokeDasharray="4 4" fill="none" />
            <Area type="monotone" dataKey="remaining" name={usePts ? 'Points left' : 'Tasks left'} stroke="#E16B16" strokeWidth={2} fill="#E16B1622" connectNulls={false} />
          </AreaChart>
        </ResponsiveContainer>
      );
    }
    case 'velocity': {
      const list = widget.config.listId ? wd.listMap.get(widget.config.listId) : undefined;
      const folder = list?.folderId ? wd.folderMap.get(list.folderId) : wd.spaces.flatMap((sp) => sp.folders).find((f) => f.sprint);
      const sprints = (folder?.lists ?? []).filter((l) => l.sprintStart).slice(-8);
      if (!sprints.length) return <Hint text="Create a Sprint folder, then pick one of its sprints as the data source." />;
      const data = sprints.map((l) => ({
        name: l.name.replace(/\s*\(.*\)$/, ''),
        value: allTasks.filter((t) => t.listId === l.id && !t.parentId && isDone(t.status.type)).reduce((n, t) => n + (t.points ?? 1), 0),
        color: '#7B68EE',
      }));
      return <Bars data={data} unit=" pts" />;
    }
    case 'cumulative_flow': {
      const days = eachDayOfInterval({ start: addDays(startOfDay(new Date()), -29), end: startOfDay(new Date()) });
      const data = days.map((d) => {
        const end = addDays(d, 1).getTime();
        const existing = tasks.filter((t) => new Date(t.createdAt).getTime() < end);
        const doneN = existing.filter((t) => t.closedAt && isDone(t.status.type) && new Date(t.closedAt).getTime() < end).length;
        const active = existing.filter((t) => !(t.closedAt && isDone(t.status.type) && new Date(t.closedAt).getTime() < end) && t.status.type === 'active').length;
        return { name: format(d, 'MMM d'), done: doneN, active, todo: existing.length - doneN - active };
      });
      return (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 6, left: -26, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} interval={6} />
            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} />
            <RTooltip contentStyle={tooltipStyle} />
            <Area type="monotone" stackId="1" dataKey="done" name="Done" stroke="#00B884" fill="#00B88455" />
            <Area type="monotone" stackId="1" dataKey="active" name="In progress" stroke="#5F55EE" fill="#5F55EE55" />
            <Area type="monotone" stackId="1" dataKey="todo" name="To do" stroke="#87909E" fill="#87909E44" />
          </AreaChart>
        </ResponsiveContainer>
      );
    }
    case 'time_in_status':
    case 'cycle_time':
    case 'lead_time':
      return <StatusTimeWidget kind={widget.type} config={widget.config} />;
    case 'burnup': {
      const days = eachDayOfInterval({ start: addDays(startOfDay(new Date()), -29), end: startOfDay(new Date()) });
      const top = tasks.filter((t) => !t.parentId);
      const usePts = top.some((t) => t.points);
      const w = (t: Task) => (usePts ? (t.points ?? 0) : 1);
      const data = days.map((d) => {
        const end = addDays(d, 1).getTime();
        const existing = top.filter((t) => new Date(t.createdAt).getTime() < end);
        return {
          name: format(d, 'MMM d'),
          scope: existing.reduce((n, t) => n + w(t), 0),
          done: existing.filter((t) => t.closedAt && isDone(t.status.type) && new Date(t.closedAt).getTime() < end).reduce((n, t) => n + w(t), 0),
        };
      });
      return (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 6, left: -26, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} interval={6} />
            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} />
            <RTooltip contentStyle={tooltipStyle} />
            <Area type="monotone" dataKey="scope" name={usePts ? 'Total points' : 'Total tasks'} stroke="#87909E" strokeDasharray="4 3" fill="none" />
            <Area type="monotone" dataKey="done" name="Completed" stroke="#00B884" strokeWidth={2} fill="#00B88422" />
          </AreaChart>
        </ResponsiveContainer>
      );
    }
    case 'calculation': {
      const field = String(widget.config.field ?? 'points');
      const values = tasks
        .map((t) => (field === 'points' ? t.points : field === 'timeEstimate' ? t.timeEstimate : field === 'timeSpent' ? t.timeSpent / 60 : field.startsWith('cf:') ? Number(t.fields[field.slice(3)]) : null))
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const op = String(widget.config.op ?? 'sum');
      const n = op === 'count' ? values.length : !values.length ? 0 : op === 'avg' ? values.reduce((a, b) => a + b, 0) / values.length : op === 'min' ? Math.min(...values) : op === 'max' ? Math.max(...values) : values.reduce((a, b) => a + b, 0);
      const isTime = field === 'timeEstimate' || field === 'timeSpent';
      const label = field === 'points' ? 'sprint points' : field === 'timeEstimate' ? 'estimated' : field === 'timeSpent' ? 'tracked' : (wd.fields.find((f) => `cf:${f.id}` === field)?.name ?? field);
      return (
        <div className="flex h-full flex-col justify-center">
          <div className="text-[34px] leading-none font-bold tabular-nums">{isTime && op !== 'count' ? formatDuration(Math.round(n * 60)) : Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1)}</div>
          <div className="mt-1 text-xs text-fg-muted">
            {op === 'avg' ? 'average' : op} · {label} · {values.length} task(s)
          </div>
        </div>
      );
    }
    case 'goals':
      return <GoalsWidget />;
    case 'embed':
      return /^https:\/\//i.test(widget.config.url ?? '') ? (
        <iframe title={widget.title} src={widget.config.url} className="h-full w-full rounded-md border border-line bg-white" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer" />
      ) : (
        <Hint text="Set an https:// URL from the widget menu." />
      );
    case 'time_bar': {
      const data = wd.members
        .map((m) => ({ name: m.name.split(' ')[0], value: +(time.filter((e) => e.userId === m.id).reduce((s, e) => s + e.duration, 0) / 3600).toFixed(1), color: m.color }))
        .filter((d) => d.value);
      return data.length ? <Bars data={data} unit="h" /> : <div className="flex h-full items-center justify-center text-[13px] text-fg-faint">No time tracked this week</div>;
    }
    case 'task_list': {
      const f = widget.config.filter ?? 'overdue';
      let list: Task[];
      if (f === 'overdue') list = tasks.filter(isOverdue).sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
      else if (f === 'due_soon') list = open.filter((t) => t.dueDate && differenceInCalendarDays(new Date(t.dueDate), new Date()) >= 0 && differenceInCalendarDays(new Date(t.dueDate), new Date()) <= 7);
      else if (f === 'urgent') list = open.filter((t) => t.priority && t.priority <= 2);
      else list = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 15);
      return (
        <div className="-mx-4 h-full overflow-y-auto">
          {list.map((t) => (
            <button key={t.id} onClick={() => openTask(t.id)} className="flex h-9 w-full items-center gap-2 px-4 text-left hover:bg-hover">
              <StatusDot color={t.status.color} done={isDone(t.status.type)} />
              <span className="min-w-0 flex-1 truncate text-[13px]">{t.name}</span>
              <PriorityFlag priority={t.priority} size={12} />
              <span className={cn('w-16 text-right text-[12px]', dueTone(t))}>{dueLabel(t.dueDate)}</span>
            </button>
          ))}
          {!list.length && <div className="flex h-full items-center justify-center text-[13px] text-fg-faint">Nothing to show 🎉</div>}
        </div>
      );
    }
    case 'notes':
      return (
        <textarea
          defaultValue={widget.config.text}
          onBlur={(e) => e.target.value !== widget.config.text && onNotes(e.target.value)}
          placeholder="Write notes, goals or announcements…"
          className="h-full w-full resize-none rounded-lg bg-[#FFF8DB] p-3 text-[13px] leading-relaxed text-[#5c4b00] outline-none dark:bg-[#3a3420] dark:text-[#f3e3a1]"
        />
      );
    default:
      return null;
  }
}

function Bars({ data, unit, label }: { data: { name: string; value: number; color: string }[]; unit?: string; label?: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 4, left: -26, bottom: 0 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--fg-muted)' }} axisLine={false} tickLine={false} interval={0} />
        <YAxis allowDecimals={!!unit} tick={{ fontSize: 10, fill: 'var(--fg-faint)' }} axisLine={false} tickLine={false} unit={unit} />
        <RTooltip cursor={{ fill: 'var(--hover)' }} contentStyle={tooltipStyle} formatter={(v: number) => [`${v}${unit ?? ''}`, label ?? (unit ? 'Tracked' : 'Tasks')]} />
        <Bar dataKey="value" radius={[5, 5, 0, 0]} maxBarSize={44}>
          {data.map((d) => (
            <Cell key={d.name} fill={d.color} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export { formatDuration };

interface StatusReport {
  days: number;
  statuses: { name: string; color: string; type: string; seconds: number; tasks: number; avgSeconds: number }[];
  completed: { id: string; name: string; seq: number; createdAt: string; startedAt: string | null; closedAt: string }[];
}

/** Time in status, cycle time and lead time (status history comes from the server). */
function StatusTimeWidget({ kind, config }: { kind: string; config: Record<string, any> }) {
  const wd = useWorkspace()!;
  const q = new URLSearchParams({ workspaceId: wd.ws.id, days: '90', ...(config.listId ? { listId: config.listId } : config.spaceId ? { spaceId: config.spaceId } : {}) });
  const { data } = useQuery({ queryKey: ['status-report', q.toString()], queryFn: () => api.get<StatusReport>(`/reports/status-time?${q}`) });
  if (!data) return <Hint text="Loading…" />;
  if (kind === 'time_in_status') {
    const rows = data.statuses.filter((s) => s.type !== 'closed' && s.type !== 'done').map((s) => ({ name: s.name, value: +(s.avgSeconds / 86400).toFixed(1), color: s.color }));
    return rows.length ? <Bars data={rows} unit=" d" label="Average per task" /> : <Hint text="No status history yet" />;
  }
  const spans = data.completed
    .map((t) => {
      const from = kind === 'cycle_time' ? t.startedAt : t.createdAt;
      return from ? { closedAt: new Date(t.closedAt), days: (new Date(t.closedAt).getTime() - new Date(from).getTime()) / 86400000 } : null;
    })
    .filter((x): x is { closedAt: Date; days: number } => !!x && x.days >= 0);
  if (!spans.length) return <Hint text={kind === 'cycle_time' ? 'No task went through an “in progress” status to done in the last 90 days' : 'No tasks completed in the last 90 days'} />;
  const sorted = spans.map((s) => s.days).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const weeks = Array.from({ length: 8 }, (_, i) => startOfWeek(addDays(new Date(), -7 * (7 - i)), { weekStartsOn: 1 }));
  const bars = weeks.map((w) => {
    const inWeek = spans.filter((s) => s.closedAt >= w && s.closedAt < addDays(w, 7));
    return { name: format(w, 'MMM d'), value: inWeek.length ? +(inWeek.reduce((n, s) => n + s.days, 0) / inWeek.length).toFixed(1) : 0, color: kind === 'cycle_time' ? '#7B68EE' : '#0AB4FF' };
  });
  return (
    <div className="flex h-full flex-col" data-testid={`widget-${kind}`}>
      <div className="mb-2 flex items-end gap-5">
        <span>
          <span className="text-[28px] leading-none font-bold tracking-tight" data-median>
            {median < 1 ? `${Math.round(median * 24)}h` : `${median.toFixed(1)}d`}
          </span>
          <span className="ml-1 text-xs text-fg-muted">median</span>
        </span>
        <span className="text-xs text-fg-muted">
          avg {avg < 1 ? `${Math.round(avg * 24)}h` : `${avg.toFixed(1)}d`} · {spans.length} tasks · 90 days
        </span>
      </div>
      <div className="min-h-0 flex-1">
        <Bars data={bars} unit=" d" label="Average that week" />
      </div>
    </div>
  );
}

function Hint({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center px-4 text-center text-[13px] text-fg-faint">{text}</div>;
}

function GoalsWidget() {
  const wd = useWorkspace()!;
  const { data } = useQuery({ queryKey: ['goals', wd.ws.id], queryFn: () => api.get<{ id: string; name: string; color: string; progress?: number; targets?: { startValue: number; targetValue: number; currentValue: number }[] }[]>(`/goals?workspaceId=${wd.ws.id}`) });
  const progressOf = (g: NonNullable<typeof data>[number]) => {
    if (typeof g.progress === 'number') return g.progress;
    const ts = g.targets ?? [];
    if (!ts.length) return 0;
    return ts.reduce((s, t) => s + Math.max(0, Math.min(1, (t.currentValue - t.startValue) / ((t.targetValue - t.startValue) || 1))), 0) / ts.length;
  };
  if (!data?.length) return <Hint text="No Goals yet." />;
  return (
    <div className="-mx-1 h-full space-y-2.5 overflow-y-auto px-1">
      {data.map((g) => {
        const p = progressOf(g);
        return (
          <a key={g.id} href={`/goals/${g.id}`} className="block">
            <div className="mb-1 flex items-center justify-between text-[13px]">
              <span className="truncate font-medium">{g.name}</span>
              <span className="text-xs text-fg-muted tabular-nums">{Math.round(p * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-hover">
              <div className="h-full rounded-full" style={{ width: `${Math.round(p * 100)}%`, background: g.color }} />
            </div>
          </a>
        );
      })}
    </div>
  );
}

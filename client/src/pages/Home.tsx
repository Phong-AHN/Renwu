import { FEATURES } from '../lib/features';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { addDays, differenceInCalendarDays, eachDayOfInterval, endOfWeek, format, isToday, startOfDay, startOfWeek } from 'date-fns';
import { AlertCircle, CalendarClock, CheckCircle2, ChevronDown, Clock, Flame, History, Inbox, LayoutDashboard, ListChecks, Plus, Send, Target, FileText, Folder, UserCheck, Check } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage, queryClient } from '../lib/api';
import { taskActions, useMe, useTasks, useWorkspace } from '../lib/hooks';
import type { AssignedComment, Task, TimeEntry } from '../lib/types';
import { cn, dueLabel, dueTone, formatDuration, greeting, isDone, timeAgo } from '../lib/utils';
import { useUI } from '../store/ui';
import { Avatar, AvatarGroup } from '../components/ui/Avatar';
import { Tooltip } from '../components/ui/Popover';
import { PriorityFlag, SpaceIcon, StatusDot, PageLoader } from '../components/ui/misc';
import { useNotifications } from '../components/layout/Topbar';

function Card({ title, icon, right, children, className }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('card flex min-h-0 flex-col overflow-hidden', className)}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <span className="text-fg-muted">{icon}</span>
        <h2 className="flex-1 text-[14px] font-semibold">{title}</h2>
        {right}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  );
}

function TaskLine({ task, showDate = true }: { task: Task; showDate?: boolean }) {
  const openTask = useUI((s) => s.openTask);
  const wd = useWorkspace();
  const space = wd?.spaceMap.get(task.list.spaceId);
  const done = isDone(task.status.type);
  return (
    <div onClick={() => openTask(task.id)} className="group flex h-10 cursor-pointer items-center gap-2.5 px-4 hover:bg-hover">
      <button
        onClick={(e) => {
          e.stopPropagation();
          taskActions.toggleComplete(task);
        }}
        title={done ? 'Reopen' : 'Mark complete'}
        className="shrink-0"
      >
        <StatusDot color={task.status.color} done={done} size={14} />
      </button>
      <span className={cn('min-w-0 flex-1 truncate text-[13px]', done && 'text-fg-muted line-through')}>{task.name}</span>
      <span className="hidden shrink-0 items-center gap-1 truncate text-[11px] text-fg-faint sm:flex">
        {space && <SpaceIcon name={space.name} color={space.color} size={14} />}
        {task.list.name}
      </span>
      <PriorityFlag priority={task.priority} size={13} />
      {showDate && <span className={cn('w-[92px] shrink-0 text-right text-[12px] whitespace-nowrap', dueTone(task))}>{dueLabel(task.dueDate) || '—'}</span>}
    </div>
  );
}

function Bucket({ title, tasks, color, defaultOpen = true, empty }: { title: string; tasks: Task[]; color: string; defaultOpen?: boolean; empty?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-line last:border-b-0">
      <button onClick={() => setOpen(!open)} className="flex h-9 w-full items-center gap-2 px-4 text-left hover:bg-hover">
        <ChevronDown size={14} className={cn('text-fg-faint transition-transform', !open && '-rotate-90')} />
        <span className="text-[12px] font-semibold tracking-wide uppercase" style={{ color }}>
          {title}
        </span>
        <span className="text-xs text-fg-faint">{tasks.length}</span>
      </button>
      {open && (tasks.length ? tasks.map((t) => <TaskLine key={t.id} task={t} />) : <div className="px-10 pb-3 text-xs text-fg-faint">{empty ?? 'Nothing here'}</div>)}
    </div>
  );
}

export default function HomePage() {
  const me = useMe();
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const { recents, openCreateTask, openTask } = useUI();
  const { data: tasks, isLoading } = useTasks({ type: 'workspace', id: wd.ws.id });
  const { data: notifications } = useNotifications();
  const [tab, setTab] = useState<'todo' | 'done' | 'delegated'>('todo');
  const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const { data: time } = useQuery({
    queryKey: ['time', 'week', wd.ws.id, me.id],
    queryFn: () => api.get<TimeEntry[]>(`/time?workspaceId=${wd.ws.id}&userId=${me.id}&from=${weekStart.toISOString()}&to=${addDays(weekStart, 7).toISOString()}`),
  });

  const mine = useMemo(() => (tasks ?? []).filter((t) => t.assignees.some((a) => a.id === me.id)), [tasks, me.id]);
  const buckets = useMemo(() => {
    const open = mine.filter((t) => !isDone(t.status.type));
    const diff = (t: Task) => differenceInCalendarDays(new Date(t.dueDate!), new Date());
    const byDue = (a: Task, b: Task) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || (a.priority ?? 9) - (b.priority ?? 9);
    return {
      overdue: open.filter((t) => t.dueDate && diff(t) < 0).sort(byDue),
      today: open.filter((t) => t.dueDate && diff(t) === 0).sort(byDue),
      next: open.filter((t) => t.dueDate && diff(t) > 0).sort(byDue),
      unscheduled: open.filter((t) => !t.dueDate),
      done: mine
        .filter((t) => isDone(t.status.type) && t.closedAt && differenceInCalendarDays(new Date(), new Date(t.closedAt)) <= 14)
        .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '')),
      delegated: (tasks ?? []).filter((t) => t.creatorId === me.id && !isDone(t.status.type) && t.assignees.length && !t.assignees.some((a) => a.id === me.id)),
      priorities: open.filter((t) => t.priority && t.priority <= 2).sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || byDue(a, b)),
    };
  }, [mine, tasks, me.id]);

  const week = eachDayOfInterval({ start: weekStart, end: endOfWeek(new Date(), { weekStartsOn: 1 }) });
  const perDay = week.map((d) => (time ?? []).filter((e) => startOfDay(new Date(e.startedAt)).getTime() === startOfDay(d).getTime()).reduce((s, e) => s + e.duration, 0));
  const totalWeek = perDay.reduce((a, b) => a + b, 0);
  const maxDay = Math.max(1, ...perDay);
  const unread = notifications?.filter((n) => !n.read && !n.cleared).length ?? 0;
  const agenda = (tasks ?? [])
    .filter((t) => t.dueDate && isToday(new Date(t.dueDate)) && t.assignees.some((a) => a.id === me.id))
    .concat(buckets.overdue.slice(0, 3));

  if (isLoading) return <PageLoader />;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1400px] px-6 py-6">
        <div className="mb-6 flex flex-wrap items-end gap-4">
          <div className="flex-1">
            <p className="text-[13px] text-fg-muted">{format(new Date(), 'EEEE, MMMM d')}</p>
            <h1 className="mt-0.5 text-[26px] font-bold tracking-tight">
              {greeting()}, {me.name.split(' ')[0]} 👋
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Stat icon={<AlertCircle size={15} />} label="Overdue" value={buckets.overdue.length} color="#E44C4C" />
            <Stat icon={<CalendarClock size={15} />} label="Due today" value={buckets.today.length} color="#E16B16" />
            <Stat icon={<Inbox size={15} />} label="Unread" value={unread} color="#7B68EE" onClick={() => navigate('/inbox')} />
            <button className="btn btn-primary h-[52px] px-4" onClick={() => openCreateTask({})}>
              <Plus size={16} /> New task
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card
            className="h-[560px] xl:col-span-2"
            title="My Work"
            icon={<ListChecks size={16} />}
            right={
              <div className="flex rounded-md border border-line p-0.5 text-xs">
                {(
                  [
                    ['todo', 'To Do'],
                    ['done', 'Done'],
                    ['delegated', 'Delegated'],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} onClick={() => setTab(k)} className={cn('rounded px-2.5 py-1', tab === k ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
                    {l}
                  </button>
                ))}
              </div>
            }
          >
            {tab === 'todo' && (
              <>
                <Bucket title="Today" tasks={buckets.today} color="#E16B16" empty="Nothing due today 🎉" />
                <Bucket title="Overdue" tasks={buckets.overdue} color="#E44C4C" empty="You're all caught up" />
                <Bucket title="Next" tasks={buckets.next} color="#0AB4FF" />
                <Bucket title="Unscheduled" tasks={buckets.unscheduled} color="#87909E" defaultOpen={false} />
              </>
            )}
            {tab === 'done' &&
              (buckets.done.length ? buckets.done.map((t) => <TaskLine key={t.id} task={t} />) : <Empty text="No tasks completed in the last 2 weeks" />)}
            {tab === 'delegated' &&
              (buckets.delegated.length ? (
                buckets.delegated.map((t) => (
                  <div key={t.id} className="flex items-center pr-4">
                    <div className="min-w-0 flex-1">
                      <TaskLine task={t} />
                    </div>
                    <AvatarGroup users={t.assignees} size="xs" />
                  </div>
                ))
              ) : (
                <Empty text="Tasks you assign to others show up here" />
              ))}
          </Card>

          <Card className="h-[560px]" title="Agenda" icon={<CalendarClock size={16} />} right={<span className="text-xs text-fg-faint">{format(new Date(), 'MMM d')}</span>}>
            <div className="grid grid-cols-7 gap-1 border-b border-line p-3">
              {week.map((d) => {
                const count = mine.filter((t) => t.dueDate && startOfDay(new Date(t.dueDate)).getTime() === startOfDay(d).getTime() && !isDone(t.status.type)).length;
                return (
                  <div key={d.toISOString()} className={cn('flex flex-col items-center rounded-lg py-1.5', isToday(d) ? 'bg-primary text-white' : 'text-fg-muted')}>
                    <span className="text-[10px] uppercase">{format(d, 'EEEEE')}</span>
                    <span className="text-[14px] font-semibold">{format(d, 'd')}</span>
                    <span className={cn('mt-0.5 h-1.5 w-1.5 rounded-full', count ? (isToday(d) ? 'bg-white' : 'bg-primary') : 'bg-transparent')} />
                  </div>
                );
              })}
            </div>
            {agenda.length ? (
              <div className="space-y-2 p-3">
                {agenda.map((t) => (
                  <button key={t.id} onClick={() => openTask(t.id)} className="flex w-full items-start gap-3 rounded-lg border border-line p-2.5 text-left hover:bg-hover">
                    <span className="mt-0.5 h-8 w-1 shrink-0 rounded-full" style={{ background: t.status.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{t.name}</span>
                      <span className={cn('text-[11px]', dueTone(t))}>
                        {dueLabel(t.dueDate)} · {t.list.name}
                      </span>
                    </span>
                    <PriorityFlag priority={t.priority} size={13} />
                  </button>
                ))}
              </div>
            ) : (
              <Empty text="Your agenda is clear for today" />
            )}
          </Card>

          <AssignedCommentsCard />

          <Card className="h-[380px]" title="Priorities" icon={<Flame size={16} />} right={<span className="text-xs text-fg-faint">Urgent & high</span>}>
            {buckets.priorities.length ? buckets.priorities.map((t) => <TaskLine key={t.id} task={t} />) : <Empty text="No urgent or high priority tasks" />}
          </Card>

          <Card className="h-[380px]" title="Recents" icon={<History size={16} />}>
            {recents.length ? (
              recents.slice(0, 12).map((r) => (
                <button
                  key={`${r.type}-${r.id}`}
                  onClick={() =>
                    r.type === 'task'
                      ? openTask(r.id)
                      : navigate(r.type === 'list' ? `/l/${r.id}` : r.type === 'folder' ? `/f/${r.id}` : r.type === 'space' ? `/s/${r.id}` : `/${r.type}s/${r.id}`)
                  }
                  className="flex h-10 w-full items-center gap-2.5 px-4 text-left hover:bg-hover"
                >
                  <RecentIcon type={r.type} color={r.color} />
                  <span className="flex-1 truncate text-[13px]">{r.name}</span>
                  <span className="text-[11px] text-fg-faint">{timeAgo(new Date(r.at))}</span>
                </button>
              ))
            ) : (
              <Empty text="Items you open will appear here" />
            )}
          </Card>

          <Card className="h-[380px]" title="Time tracked this week" icon={<Clock size={16} />} right={<span className="text-[13px] font-semibold">{formatDuration(totalWeek)}</span>}>
            <div className="flex h-full items-end gap-2 px-5 pt-6 pb-8">
              {week.map((d, i) => (
                <div key={d.toISOString()} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="text-[10px] text-fg-faint">{perDay[i] ? formatDuration(perDay[i]) : ''}</span>
                  <div className={cn('w-full max-w-[34px] rounded-t-md transition-all', isToday(d) ? 'bg-primary' : 'bg-primary/35')} style={{ height: `${(perDay[i] / maxDay) * 75}%`, minHeight: perDay[i] ? 4 : 2 }} />
                  <span className={cn('text-[11px]', isToday(d) ? 'font-semibold text-primary' : 'text-fg-muted')}>{format(d, 'EEE')}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className={cn('mt-5 grid grid-cols-2 gap-3', FEATURES.chat ? 'md:grid-cols-4' : 'md:grid-cols-3')}>
          {[
            { to: '/docs', icon: <FileText size={18} />, label: 'Docs', hint: 'Wikis & knowledge' },
            { to: '/dashboards', icon: <LayoutDashboard size={18} />, label: 'Dashboards', hint: 'Reporting at a glance' },
            { to: '/goals', icon: <Target size={18} />, label: 'Goals', hint: 'Track OKRs & targets' },
            ...(FEATURES.chat ? [{ to: '/chat', icon: <Send size={18} />, label: 'Chat', hint: 'Talk with your team' }] : []),
          ].map((x) => (
            <Link key={x.to} to={x.to} className="card flex items-center gap-3 p-4 transition-shadow hover:shadow-md">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary">{x.icon}</span>
              <span>
                <span className="block text-[14px] font-semibold">{x.label}</span>
                <span className="block text-xs text-fg-muted">{x.hint}</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value, color, onClick }: { icon: ReactNode; label: string; value: number; color: string; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="card flex h-[52px] items-center gap-3 px-4 text-left hover:shadow-sm">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: `${color}1a`, color }}>
        {icon}
      </span>
      <span>
        <span className="block text-[18px] leading-tight font-bold">{value}</span>
        <span className="block text-[11px] text-fg-muted">{label}</span>
      </span>
    </button>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2 p-6 text-center text-[13px] text-fg-faint">
      <CheckCircle2 size={22} />
      {text}
    </div>
  );
}

function RecentIcon({ type, color }: { type: string; color?: string | null }) {
  if (type === 'task') return <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color ?? '#87909E' }} />;
  if (type === 'list') return <span className="h-2.5 w-2.5 rounded-full" style={{ background: color || 'var(--fg-faint)' }} />;
  if (type === 'folder') return <Folder size={14} className="text-fg-muted" />;
  if (type === 'space') return <span className="h-3 w-3 rounded" style={{ background: color ?? '#7B68EE' }} />;
  return <FileText size={14} className="text-fg-muted" />;
}

/** Comments assigned to me that still need doing (ClickUp "Assigned comments"). */
function AssignedCommentsCard() {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const navigate = useNavigate();
  const { data } = useQuery({ queryKey: ['assigned-comments', wd.ws.id], queryFn: () => api.get<AssignedComment[]>(`/comments/assigned?workspaceId=${wd.ws.id}`) });
  const resolve = async (id: string) => {
    queryClient.setQueryData<AssignedComment[]>(['assigned-comments', wd.ws.id], (old) => old?.filter((c) => c.id !== id));
    await api.patch(`/comments/${id}`, { resolved: true }).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['assigned-comments'] });
  };
  return (
    <Card className="h-[380px]" title="Assigned comments" icon={<UserCheck size={16} />} right={<span className="text-xs text-fg-faint">{data?.length ?? 0} open</span>}>
      {data?.length ? (
        <div className="divide-y divide-line" data-testid="assigned-comments">
          {data.map((c) => (
            <div key={c.id} className="group flex items-start gap-2.5 px-4 py-2.5 hover:bg-hover">
              <Tooltip content="Resolve">
                <button onClick={() => resolve(c.id)} className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong text-transparent hover:border-[#00B884] hover:text-[#00B884]" aria-label="Resolve">
                  <Check size={11} />
                </button>
              </Tooltip>
              <button className="min-w-0 flex-1 text-left" onClick={() => (c.task ? openTask(c.task.id) : c.doc && navigate(`/docs/${c.doc.id}`))}>
                <span className="line-clamp-2 text-[13px]">{htmlToPlain(c.body)}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-fg-faint">
                  <Avatar user={c.user} size="xs" /> {c.user.name} · {c.task ? c.task.name : c.doc?.title || 'Untitled doc'} · {timeAgo(c.createdAt)}
                </span>
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Empty text="No comments waiting for you" />
      )}
    </Card>
  );
}

const htmlToPlain = (html: string) => {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.textContent ?? '';
};

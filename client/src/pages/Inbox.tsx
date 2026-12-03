import { useMemo, useState } from 'react';
import { isToday, isYesterday } from 'date-fns';
import { AlertCircle, AtSign, Bell, CheckCheck, Clock, Eye, EyeOff, Inbox as InboxIcon, MessageSquare, Trash2, Undo2, UserPlus, CircleDot, Calendar, Flag } from 'lucide-react';
import { api, queryClient } from '../lib/api';
import { useWorkspace } from '../lib/hooks';
import type { Notification } from '../lib/types';
import { cn, timeAgo } from '../lib/utils';
import { useUI } from '../store/ui';
import { useNotifications } from '../components/layout/Topbar';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader, StatusPill } from '../components/ui/misc';
import { Tooltip } from '../components/ui/Popover';

type Tab = 'primary' | 'later' | 'cleared';

const TYPE_ICON: Record<string, React.ReactNode> = {
  mention: <AtSign size={11} />,
  chat_mention: <AtSign size={11} />,
  comment: <MessageSquare size={11} />,
  assigned: <UserPlus size={11} />,
  comment_assigned: <UserPlus size={11} />,
  comment_resolved: <MessageSquare size={11} />,
  status: <CircleDot size={11} />,
  due_date: <Calendar size={11} />,
  priority: <Flag size={11} />,
  due_soon: <Clock size={11} />,
  overdue: <AlertCircle size={11} />,
};

export default function InboxPage() {
  const wd = useWorkspace()!;
  const { data, isLoading } = useNotifications();
  const openTask = useUI((s) => s.openTask);
  const [tab, setTab] = useState<Tab>('primary');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const patchLocal = (ids: string[], patch: Partial<Notification>) =>
    queryClient.setQueryData<Notification[]>(['notifications', wd.ws.id], (old) => old?.map((n) => (ids.includes(n.id) ? { ...n, ...patch } : n)));
  const update = (n: Notification, patch: Partial<Pick<Notification, 'read' | 'later' | 'cleared'>>) => {
    patchLocal([n.id], patch);
    api.patch(`/notifications/${n.id}`, patch).catch(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }));
  };
  const bulk = (ids: string[] | undefined, patch: Partial<Pick<Notification, 'read' | 'later' | 'cleared'>>) => {
    if (ids) patchLocal(ids, patch);
    api.post('/notifications/bulk', { workspaceId: wd.ws.id, ids, data: patch }).then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }));
  };

  const items = useMemo(() => {
    const all = data ?? [];
    const scoped = all.filter((n) => (tab === 'cleared' ? n.cleared : tab === 'later' ? n.later && !n.cleared : !n.later && !n.cleared));
    return unreadOnly ? scoped.filter((n) => !n.read) : scoped;
  }, [data, tab, unreadOnly]);
  const counts = {
    primary: (data ?? []).filter((n) => !n.later && !n.cleared && !n.read).length,
    later: (data ?? []).filter((n) => n.later && !n.cleared).length,
    cleared: 0,
  };
  const groups = useMemo(() => {
    const out: { label: string; items: Notification[] }[] = [];
    for (const n of items) {
      const d = new Date(n.createdAt);
      const label = isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : 'Earlier';
      const g = out.find((x) => x.label === label);
      if (g) g.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [items]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <InboxIcon size={18} className="text-fg-muted" />
        <h1 className="text-[16px] font-semibold">Inbox</h1>
        <div className="ml-3 flex h-full items-center gap-1">
          {(['primary', 'later', 'cleared'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn('relative flex h-full items-center gap-1.5 px-2.5 text-[13px] capitalize', tab === t ? 'font-medium text-fg after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary' : 'text-fg-muted hover:text-fg')}
            >
              {t}
              {counts[t] > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-bold text-white">{counts[t]}</span>}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button className={cn('btn btn-sm', unreadOnly ? 'btn-secondary text-primary' : 'btn-ghost')} onClick={() => setUnreadOnly(!unreadOnly)}>
          {unreadOnly ? <EyeOff size={14} /> : <Eye size={14} />} Unread only
        </button>
        {tab === 'primary' && (
          <>
            <button className="btn btn-ghost btn-sm" onClick={() => bulk(items.map((n) => n.id), { read: true })}>
              <CheckCheck size={14} /> Mark all read
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => bulk(items.map((n) => n.id), { cleared: true })}>
              <Trash2 size={14} /> Clear all
            </button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <PageLoader />
        ) : !items.length ? (
          <EmptyState
            icon={<Bell />}
            title={tab === 'primary' ? 'Inbox zero! 🎉' : tab === 'later' ? 'Nothing saved for later' : 'No cleared notifications'}
            description={tab === 'primary' ? "You're all caught up. New mentions, assignments and comments will appear here." : undefined}
          />
        ) : (
          <div className="mx-auto max-w-[920px] px-5 py-4">
            {groups.map((g) => (
              <div key={g.label} className="mb-5">
                <div className="mb-1.5 px-1 text-[11px] font-semibold tracking-wide text-fg-faint uppercase">{g.label}</div>
                <div className="card overflow-hidden">
                  {g.items.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (!n.read) update(n, { read: true });
                        if (n.task) openTask(n.task.id);
                      }}
                      className={cn('group flex cursor-pointer items-start gap-3 border-b border-line px-4 py-3 last:border-b-0 hover:bg-hover', !n.read && 'bg-primary-soft/30')}
                    >
                      <div className="relative mt-0.5">
                        {n.actor ? (
                          <Avatar user={n.actor} size="md" />
                        ) : (
                          <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-white', n.type === 'overdue' ? 'bg-[#E44C4C]' : 'bg-[#F8AE00]')}>
                            <Clock size={14} />
                          </span>
                        )}
                        <span className="absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-surface bg-primary text-white">
                          {TYPE_ICON[n.type] ?? <Bell size={9} />}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        {n.task && (
                          <div className="mb-0.5 flex items-center gap-2">
                            <StatusPill name={n.task.status.name} color={n.task.status.color} className="h-[18px] px-1.5 text-[9px]" />
                            <span className="truncate text-[13px] font-semibold">{n.task.name}</span>
                            <span className="truncate text-[11px] text-fg-faint">in {n.task.list.name}</span>
                          </div>
                        )}
                        <p className="text-[13px] text-fg-muted">
                          {n.actor ? (
                            <>
                              <b className="font-medium text-fg">{n.actor.name}</b> {n.text}
                            </>
                          ) : (
                            <span className={cn('font-medium', n.type === 'overdue' ? 'text-[#E44C4C]' : 'text-[#B07A00] dark:text-[#f3c969]')}>⏰ {n.text}</span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="text-[11px] text-fg-faint group-hover:hidden">{timeAgo(n.createdAt)}</span>
                        {!n.read && <span className="h-2 w-2 rounded-full bg-primary group-hover:hidden" />}
                        <div className="hidden items-center gap-0.5 group-hover:flex" onClick={(e) => e.stopPropagation()}>
                          <Tooltip content={n.read ? 'Mark unread' : 'Mark read'}>
                            <button className="icon-btn" onClick={() => update(n, { read: !n.read })}>
                              {n.read ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </Tooltip>
                          {tab !== 'cleared' && (
                            <Tooltip content={n.later ? 'Move to Primary' : 'Save for later'}>
                              <button className="icon-btn" onClick={() => update(n, { later: !n.later })}>
                                <Clock size={14} />
                              </button>
                            </Tooltip>
                          )}
                          <Tooltip content={n.cleared ? 'Restore' : 'Clear'}>
                            <button className="icon-btn" onClick={() => update(n, { cleared: !n.cleared, read: true })}>
                              {n.cleared ? <Undo2 size={14} /> : <CheckCheck size={14} />}
                            </button>
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

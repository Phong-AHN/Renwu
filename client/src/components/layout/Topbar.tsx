import { FEATURES } from '../../lib/features';
import { useIsMobile } from '../../lib/useMediaQuery';
import { NotepadButton, RemindersButton } from './PersonalTools';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  CheckSquare,
  FileText,
  LayoutDashboard,
  ListPlus,
  LogOut,
  Monitor,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Square,
  Sun,
  Target,
  Users,
  User as UserIcon,
  Hash,
  Presentation,
} from 'lucide-react';
import { api, queryClient } from '../../lib/api';
import { useMe, useWorkspace } from '../../lib/hooks';
import { useAuth } from '../../store/auth';
import { useUI, type Theme } from '../../store/ui';
import type { Notification, TimeEntry } from '../../lib/types';
import { cn, formatDuration } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';
import { MenuItem, Popover, Tooltip } from '../ui/Popover';
import { Logo } from '../ui/misc';
import { createDoc } from '../../lib/docs';
import { CreateLocationModal, type CreateKind } from './CreateLocationModal';

export function useNotifications() {
  const ws = useUI((s) => s.workspaceId);
  return useQuery({
    queryKey: ['notifications', ws],
    queryFn: () => api.get<Notification[]>(`/notifications?workspaceId=${ws}`),
    enabled: !!ws,
    refetchInterval: 60_000,
  });
}

export function useRunningTimer() {
  return useQuery({ queryKey: ['time', 'running'], queryFn: () => api.get<TimeEntry | null>('/time/running') });
}

function RunningTimer() {
  const { data: entry } = useRunningTimer();
  const openTask = useUI((s) => s.openTask);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!entry) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [entry]);
  if (!entry) return null;
  const elapsed = (Date.now() - new Date(entry.startedAt).getTime()) / 1000;
  const stop = async () => {
    await api.post('/time/stop');
    queryClient.invalidateQueries({ queryKey: ['time'] });
    queryClient.invalidateQueries({ queryKey: ['task', entry.taskId] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };
  return (
    <div className="flex h-8 items-center gap-1 rounded-md bg-white/10 pr-1 pl-2.5 text-[13px] text-white">
      <span className="h-2 w-2 animate-pulse rounded-full bg-[#00B884]" />
      <button className="max-w-[160px] truncate px-1 hover:underline" onClick={() => openTask(entry.taskId)} title={entry.task?.name}>
        {entry.task?.name}
      </button>
      <span className="font-mono text-xs tabular-nums">{formatDuration(elapsed, { seconds: true })}</span>
      <Tooltip content="Stop timer">
        <button onClick={stop} className="ml-1 flex h-6 w-6 items-center justify-center rounded bg-[#E44C4C] hover:opacity-90">
          <Square size={10} fill="#fff" />
        </button>
      </Tooltip>
    </div>
  );
}

export function Topbar() {
  const isMobile = useIsMobile();
  const me = useMe();
  const wd = useWorkspace();
  const navigate = useNavigate();
  const { toggleSidebar, setCommandOpen, openCreateTask, theme, setTheme } = useUI();
  const logout = useAuth((s) => s.logout);
  const { data: notifications } = useNotifications();
  const unread = notifications?.filter((n) => !n.read && !n.cleared && !n.later).length ?? 0;
  const [creating, setCreating] = useState<CreateKind | null>(null);

  const setThemeAndSave = (t: Theme) => {
    setTheme(t);
    api.patch('/auth/me', { theme: t }).catch(() => undefined);
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 bg-topbar px-2.5 text-white">
      <button className="flex h-8 w-8 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white" onClick={() => (isMobile ? useUI.getState().setMobileNav(!useUI.getState().mobileNav) : toggleSidebar())} title="Toggle sidebar  [">
        <PanelLeft size={17} />
      </button>
      <Link to="/home" className="flex items-center gap-2 pr-2">
        <Logo size={24} />
        <span className="hidden text-[15px] font-bold tracking-tight sm:inline">Renwu</span>
      </Link>

      <div className="flex flex-1 justify-center">
        <button
          onClick={() => setCommandOpen(true)}
          className="flex h-8 w-full max-w-[520px] items-center gap-2 rounded-lg bg-white/10 px-3 text-[13px] text-white/60 transition-colors hover:bg-white/15"
        >
          <Search size={15} />
          <span className="hidden flex-1 text-left sm:inline">Search tasks, docs, people…</span>
          <span className="hidden items-center gap-0.5 text-[11px] text-white/50 sm:flex">
            <kbd className="rounded bg-white/10 px-1.5 py-0.5">Ctrl</kbd>
            <kbd className="rounded bg-white/10 px-1.5 py-0.5">K</kbd>
          </span>
        </button>
      </div>

      <RunningTimer />

      <Popover
        placement="bottom-end"
        render={({ close }) => (
          <div className="menu w-[230px]">
            <div className="menu-label">Create</div>
            <MenuItem icon={<CheckSquare size={15} />} onClick={() => (close(), openCreateTask({}))} right={<span className="kbd">T</span>}>
              Task
            </MenuItem>
            <MenuItem
              icon={<FileText size={15} />}
              onClick={async () => {
                close();
                const doc = await createDoc(wd!.ws.id);
                if (doc) navigate(`/docs/${doc.id}`);
              }}
            >
              Doc
            </MenuItem>
            <MenuItem icon={<ListPlus size={15} />} onClick={() => (close(), setCreating('list'))}>
              List
            </MenuItem>
            <MenuItem icon={<Plus size={15} />} onClick={() => (close(), setCreating('space'))}>
              Space
            </MenuItem>
            <div className="menu-sep" />
            <MenuItem icon={<LayoutDashboard size={15} />} onClick={() => (close(), navigate('/dashboards?new=1'))}>
              Dashboard
            </MenuItem>
            <MenuItem icon={<Presentation size={15} />} onClick={() => (close(), navigate('/whiteboards?new=1'))}>
              Whiteboard
            </MenuItem>
            <MenuItem icon={<Target size={15} />} onClick={() => (close(), navigate('/goals?new=1'))}>
              Goal
            </MenuItem>
            {FEATURES.chat && (
              <MenuItem icon={<Hash size={15} />} onClick={() => (close(), navigate('/chat?new=1'))}>
                Channel
              </MenuItem>
            )}
          </div>
        )}
      >
        <button className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[13px] font-semibold text-white hover:bg-primary-hover">
          <Plus size={15} strokeWidth={2.5} /> <span className="hidden sm:inline">New</span>
        </button>
      </Popover>

      <RemindersButton />
      <NotepadButton />
      <Tooltip content="Inbox">
        <button onClick={() => navigate('/inbox')} className="relative flex h-8 w-8 items-center justify-center rounded-md text-white/75 hover:bg-white/10 hover:text-white">
          <Bell size={17} />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E44C4C] px-1 text-[10px] font-bold">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </Tooltip>

      <Popover
        placement="bottom-end"
        render={({ close }) => (
          <div className="menu w-[250px]">
            <div className="flex items-center gap-2.5 px-2 py-2">
              <Avatar user={me} size="lg" tooltip={false} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold">{me.name}</div>
                <div className="truncate text-xs text-fg-muted">{me.email}</div>
              </div>
            </div>
            <div className="menu-sep" />
            <MenuItem icon={<UserIcon size={15} />} onClick={() => (close(), navigate('/settings/profile'))}>
              My settings
            </MenuItem>
            <MenuItem icon={<Settings size={15} />} onClick={() => (close(), navigate('/settings/workspace'))}>
              Workspace settings
            </MenuItem>
            <MenuItem icon={<Users size={15} />} onClick={() => (close(), navigate('/settings/members'))}>
              People
            </MenuItem>
            <div className="menu-sep" />
            <div className="menu-label">Theme</div>
            <div className="grid grid-cols-3 gap-1 px-1 pb-1">
              {(
                [
                  ['light', <Sun size={14} key="l" />, 'Light'],
                  ['dark', <Moon size={14} key="d" />, 'Dark'],
                  ['system', <Monitor size={14} key="s" />, 'Auto'],
                ] as const
              ).map(([t, icon, label]) => (
                <button
                  key={t}
                  onClick={() => setThemeAndSave(t)}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-md border py-1.5 text-[11px]',
                    theme === t ? 'border-primary bg-primary-soft text-primary' : 'border-line text-fg-muted hover:bg-hover',
                  )}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
            <div className="menu-sep" />
            <MenuItem
              icon={<LogOut size={15} />}
              onClick={() => {
                close();
                logout();
                queryClient.clear();
                navigate('/login');
              }}
            >
              Log out
            </MenuItem>
          </div>
        )}
      >
        <button className="ml-1 rounded-full ring-2 ring-transparent hover:ring-white/30">
          <Avatar user={me} size="md" tooltip={false} />
        </button>
      </Popover>

      {creating && <CreateLocationModal kind={creating} onClose={() => setCreating(null)} />}
    </header>
  );
}

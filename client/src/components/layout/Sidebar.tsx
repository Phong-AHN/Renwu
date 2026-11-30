import { FEATURES } from '../../lib/features';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Folder as FolderIcon,
  FolderOpen,
  Home,
  Inbox,
  Layers,
  LayoutDashboard,
  Link2,
  ListIcon,
  MessageCircle,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Settings2,
  Star,
  StarOff,
  Target,
  Trash2,
  UserPlus,
  CircleDot,
  Lock,
  Share2,
  LayoutTemplate,
  Zap,
  Presentation,
} from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace, useWorkspaces } from '../../lib/hooks';
import { useUI } from '../../store/ui';
import type { Favorite, Folder, List, Space } from '../../lib/types';
import { cn, copyToClipboard } from '../../lib/utils';
import { MenuItem, Popover, Tooltip } from '../ui/Popover';
import { ShareSpaceModal } from './ShareSpaceModal';
import { TemplateMenu, saveAsTemplate } from '../library/Templates';
import { ColorSwatches, SpaceIcon } from '../ui/misc';
import { confirmDialog, promptDialog } from '../ui/Modal';
import { useNotifications } from './Topbar';
import { CreateLocationModal, type CreateKind } from './CreateLocationModal';
import { StatusEditorModal } from './StatusEditor';
import { createDoc } from '../../lib/docs';

const refresh = () => queryClient.invalidateQueries({ queryKey: ['bootstrap'] });

async function mutate(fn: () => Promise<unknown>, success?: string) {
  try {
    await fn();
    await refresh();
    if (success) toast.success(success);
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export function Sidebar({ drawer }: { drawer?: boolean } = {}) {
  const wd = useWorkspace();
  const { sidebarCollapsed, sidebarWidth, setSidebarWidth } = useUI();
  const { data: notifications } = useNotifications();
  const unread = notifications?.filter((n) => !n.read && !n.cleared && !n.later).length ?? 0;
  const [create, setCreate] = useState<{ kind: CreateKind; spaceId?: string; folderId?: string | null } | null>(null);
  const [statusTarget, setStatusTarget] = useState<{ type: 'space' | 'list'; id: string } | null>(null);
  const [favOpen, setFavOpen] = useState(true);
  const [spacesOpen, setSpacesOpen] = useState(true);
  const navigate = useNavigate();

  const isGuest = useWorkspace()?.role === 'guest';
  // Guests only get what's shared with them: no workspace-wide hubs.
  const nav = [
    { to: '/home', icon: <Home size={16} />, label: 'Home' },
    { to: '/inbox', icon: <Inbox size={16} />, label: 'Inbox', badge: unread },
    ...(FEATURES.chat ? [{ to: '/chat', icon: <MessageCircle size={16} />, label: 'Chat', member: true }] : []),
    { to: '/docs', icon: <FileText size={16} />, label: 'Docs' },
    { to: '/dashboards', icon: <LayoutDashboard size={16} />, label: 'Dashboards', member: true },
    { to: '/whiteboards', icon: <Presentation size={16} />, label: 'Whiteboards', member: true },
    { to: '/goals', icon: <Target size={16} />, label: 'Goals', member: true },
    { to: '/timesheets', icon: <Clock size={16} />, label: 'Timesheets' },
    { to: '/trash', icon: <Trash2 size={16} />, label: 'Trash', member: true },
  ].filter((n) => !(isGuest && n.member));

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const move = (ev: MouseEvent) => setSidebarWidth(Math.min(420, Math.max(220, startW + ev.clientX - startX)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  if (sidebarCollapsed && !drawer) {
    return (
      <aside className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-line bg-subtle py-2">
        <WorkspaceSwitcher compact />
        <div className="my-1 h-px w-8 bg-line" />
        {nav.map((n) => (
          <Tooltip key={n.to} content={n.label} placement="right">
            <NavLink
              to={n.to}
              className={({ isActive }) =>
                cn('relative flex h-9 w-9 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-fg', isActive && 'bg-active text-primary')
              }
            >
              {n.icon}
              {!!n.badge && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#E44C4C]" />}
            </NavLink>
          </Tooltip>
        ))}
        <div className="my-1 h-px w-8 bg-line" />
        {wd?.spaces.map((s) => (
          <Tooltip key={s.id} content={s.name} placement="right">
            <button onClick={() => navigate(`/s/${s.id}`)} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-hover">
              <SpaceIcon name={s.name} color={s.color} size={22} />
            </button>
          </Tooltip>
        ))}
      </aside>
    );
  }

  return (
    <aside className={cn('relative flex shrink-0 flex-col border-r border-line bg-subtle', drawer && 'h-full')} style={{ width: drawer ? 288 : sidebarWidth }}>
      <div className="px-2 pt-2">
        <WorkspaceSwitcher />
      </div>
      <nav className="mt-1 space-y-px px-2">
        {nav.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            className={({ isActive }) =>
              cn(
                'flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-fg-muted transition-colors hover:bg-hover hover:text-fg',
                isActive && 'bg-active font-medium text-primary hover:bg-active hover:text-primary',
              )
            }
          >
            {n.icon}
            <span className="flex-1">{n.label}</span>
            {!!n.badge && <span className="rounded-full bg-[#E44C4C] px-1.5 text-[10px] leading-4 font-bold text-white">{n.badge}</span>}
          </NavLink>
        ))}
      </nav>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!!wd?.favorites.length && (
          <Section title="Favorites" open={favOpen} onToggle={() => setFavOpen(!favOpen)}>
            {wd.favorites.map((f) => (
              <FavoriteRow key={f.id} fav={f} />
            ))}
          </Section>
        )}
        <Section
          title="Spaces"
          open={spacesOpen}
          onToggle={() => setSpacesOpen(!spacesOpen)}
          actions={
            <Tooltip content="Create Space">
              <button className="icon-btn h-6 w-6" onClick={() => setCreate({ kind: 'space' })}>
                <Plus size={14} />
              </button>
            </Tooltip>
          }
        >
          <TreeLink to="/everything" icon={<Layers size={15} className="text-fg-muted" />} label="Everything" depth={0} />
          {wd?.spaces.map((s) => (
            <SpaceNode
              key={s.id}
              space={s}
              onCreate={(kind, folderId) => setCreate({ kind, spaceId: s.id, folderId })}
              onStatuses={(t) => setStatusTarget(t)}
            />
          ))}
          {!isGuest && (
            <div className="group/new mt-0.5 flex items-center">
              <button
                onClick={() => setCreate({ kind: 'space' })}
                className="flex h-8 flex-1 items-center gap-2 rounded-md px-2 text-[13px] text-fg-muted hover:bg-hover hover:text-fg"
              >
                <Plus size={15} /> New Space
              </button>
              <Popover placement="right-start" render={() => <TemplateMenu type="space" target={{}} />}>
                <button className="icon-btn h-7 w-7 opacity-0 group-hover/new:opacity-100" title="New Space from template">
                  <LayoutTemplate size={14} />
                </button>
              </Popover>
            </div>
          )}
        </Section>
      </div>

      <div className="flex items-center gap-1 border-t border-line p-2">
        <Link to="/settings/members" className="btn btn-ghost btn-sm flex-1 justify-start">
          <UserPlus size={14} /> Invite
        </Link>
        <Tooltip content="Keyboard: Ctrl+K search · T new task · [ toggle sidebar">
          <span className="kbd cursor-help px-1.5">?</span>
        </Tooltip>
      </div>
      <div onMouseDown={startResize} className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize hover:bg-primary/20" />

      {create && <CreateLocationModal kind={create.kind} spaceId={create.spaceId} folderId={create.folderId} onClose={() => setCreate(null)} />}
      {statusTarget && <StatusEditorModal target={statusTarget} onClose={() => setStatusTarget(null)} />}
    </aside>
  );
}

function Section({ title, open, onToggle, actions, children }: { title: string; open: boolean; onToggle: () => void; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-2">
      <div className="group flex h-7 items-center px-1">
        <button onClick={onToggle} className="flex flex-1 items-center gap-1 text-[11px] font-semibold tracking-wide text-fg-faint uppercase hover:text-fg-muted">
          {title}
          <ChevronDown size={12} className={cn('transition-transform', !open && '-rotate-90')} />
        </button>
        <div className="opacity-0 transition-opacity group-hover:opacity-100">{actions}</div>
      </div>
      {open && <div className="space-y-px">{children}</div>}
    </div>
  );
}

function WorkspaceSwitcher({ compact }: { compact?: boolean }) {
  const wd = useWorkspace();
  const { data: workspaces } = useWorkspaces();
  const { workspaceId, setWorkspaceId } = useUI();
  const navigate = useNavigate();
  if (!wd) return <div className="h-10" />;
  const ws = wd.ws;
  const create = async () => {
    const name = await promptDialog({ title: 'Create a new Workspace', placeholder: 'Workspace name', confirmText: 'Create' });
    if (!name) return;
    try {
      const created = await api.post<{ id: string }>('/workspaces', { name });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      setWorkspaceId(created.id);
      navigate('/home');
      toast.success('Workspace created');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Popover
      placement={compact ? 'right-start' : 'bottom-start'}
      render={({ close }) => (
        <div className="menu w-[260px]">
          <div className="menu-label">Workspaces</div>
          {workspaces?.map((w) => (
            <MenuItem
              key={w.id}
              icon={<SpaceIcon name={w.name} color={w.color} size={20} />}
              right={w.id === workspaceId ? <Check size={14} className="text-primary" /> : null}
              onClick={() => {
                close();
                if (w.id !== workspaceId) {
                  setWorkspaceId(w.id);
                  useUI.getState().openTask(null);
                  navigate('/home');
                }
              }}
            >
              {w.name}
            </MenuItem>
          ))}
          <div className="menu-sep" />
          <MenuItem icon={<Settings2 size={15} />} onClick={() => (close(), navigate('/settings/workspace'))}>
            Settings
          </MenuItem>
          <MenuItem icon={<UserPlus size={15} />} onClick={() => (close(), navigate('/settings/members'))}>
            Manage people
          </MenuItem>
          <MenuItem icon={<Plus size={15} />} onClick={() => (close(), create())}>
            Create Workspace
          </MenuItem>
        </div>
      )}
    >
      {compact ? (
        <button className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-hover">
          <SpaceIcon name={ws.name} color={ws.color} size={26} />
        </button>
      ) : (
        <button className="flex h-10 w-full items-center gap-2 rounded-lg px-1.5 hover:bg-hover">
          <SpaceIcon name={ws.name} color={ws.color} size={26} />
          <span className="flex-1 truncate text-left text-[14px] font-semibold">{ws.name}</span>
          <ChevronDown size={14} className="text-fg-faint" />
        </button>
      )}
    </Popover>
  );
}

function TreeLink({
  to,
  icon,
  label,
  depth,
  count,
  chevron,
  actions,
  onChevron,
}: {
  to: string;
  icon: ReactNode;
  label: ReactNode;
  depth: number;
  count?: number;
  chevron?: 'open' | 'closed';
  actions?: ReactNode;
  onChevron?: () => void;
}) {
  const location = useLocation();
  const active = location.pathname === to || location.pathname.startsWith(to + '/');
  return (
    <div
      className={cn(
        'group relative flex h-8 items-center rounded-md pr-1 text-[13px] transition-colors',
        active ? 'bg-active font-medium text-primary' : 'text-fg hover:bg-hover',
      )}
      style={{ paddingLeft: 6 + depth * 14 }}
    >
      {chevron ? (
        <button
          onClick={(e) => {
            e.preventDefault();
            onChevron?.();
          }}
          className="mr-0.5 flex h-5 w-4 items-center justify-center text-fg-faint hover:text-fg"
        >
          {chevron === 'open' ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
      ) : (
        <span className="w-4" />
      )}
      <Link to={to} className="flex min-w-0 flex-1 items-center gap-2 py-1">
        <span className="flex w-5 shrink-0 justify-center">{icon}</span>
        <span className="truncate">{label}</span>
      </Link>
      {count !== undefined && count > 0 && <span className="px-1 text-xs text-fg-faint group-hover:hidden">{count}</span>}
      {actions && <div className="hidden items-center group-hover:flex has-[[data-open]]:flex">{actions}</div>}
    </div>
  );
}

function useFavorite(type: Favorite['type'], entityId: string) {
  const wd = useWorkspace();
  const fav = wd?.favorites.find((f) => f.type === type && f.entityId === entityId);
  const toggle = () =>
    mutate(
      () => (fav ? api.del(`/favorites/${fav.id}`) : api.post('/favorites', { workspaceId: wd!.ws.id, type, entityId })),
      fav ? 'Removed from Favorites' : 'Added to Favorites',
    );
  return { isFav: !!fav, toggle };
}

function FavItem({ type, id, close }: { type: Favorite['type']; id: string; close: () => void }) {
  const { isFav, toggle } = useFavorite(type, id);
  return (
    <MenuItem icon={isFav ? <StarOff size={15} /> : <Star size={15} />} onClick={() => (close(), toggle())}>
      {isFav ? 'Remove from Favorites' : 'Add to Favorites'}
    </MenuItem>
  );
}

function SpaceNode({
  space,
  onCreate,
  onStatuses,
}: {
  space: Space;
  onCreate: (kind: CreateKind, folderId?: string | null) => void;
  onStatuses: (t: { type: 'space' | 'list'; id: string }) => void;
}) {
  const { expanded, setExpanded } = useUI();
  const open = expanded[space.id] ?? true;
  const navigate = useNavigate();
  const wd = useWorkspace();
  const [sharing, setSharing] = useState(false);
  const isGuest = wd?.role === 'guest';
  return (
    <div>
      {sharing && <ShareSpaceModal space={space} onClose={() => setSharing(false)} />}
      <TreeLink
        to={`/s/${space.id}`}
        icon={<SpaceIcon name={space.name} color={space.color} size={18} />}
        label={
          <span className="flex items-center gap-1">
            <span className="truncate">{space.name}</span>
            {space.private && <Lock size={11} className="shrink-0 text-fg-faint" aria-label="Private Space" />}
          </span>
        }
        depth={0}
        chevron={open ? 'open' : 'closed'}
        onChevron={() => setExpanded(space.id, !open)}
        actions={
          isGuest ? undefined : (
          <>
            <Popover
              render={({ close }) => (
                <div className="menu w-[230px]">
                  <MenuItem icon={<Share2 size={15} />} onClick={() => (close(), setSharing(true))}>
                    Share & permissions
                  </MenuItem>
                  <MenuItem icon={<LayoutTemplate size={15} />} onClick={() => (close(), saveAsTemplate('space', space.id, space.name))}>
                    Save as template
                  </MenuItem>
                  <MenuItem icon={<Pencil size={15} />} onClick={async () => {
                    close();
                    const name = await promptDialog({ title: 'Rename Space', defaultValue: space.name });
                    if (name) mutate(() => api.patch(`/spaces/${space.id}`, { name }));
                  }}>
                    Rename
                  </MenuItem>
                  <Popover
                    placement="right-start"
                    render={({ close: c2 }) => (
                      <div className="menu w-auto">
                        <ColorSwatches value={space.color} onChange={(color) => (c2(), close(), mutate(() => api.patch(`/spaces/${space.id}`, { color })))} />
                      </div>
                    )}
                  >
                    <button className="menu-item">
                      <Palette size={15} className="text-fg-muted" /> <span className="flex-1">Color</span> <ChevronRight size={13} className="text-fg-faint" />
                    </button>
                  </Popover>
                  <MenuItem icon={<CircleDot size={15} />} onClick={() => (close(), onStatuses({ type: 'space', id: space.id }))}>
                    Edit statuses
                  </MenuItem>
                  <MenuItem icon={<Link2 size={15} />} onClick={() => (close(), copyToClipboard(`${location.origin}/s/${space.id}`), toast.success('Link copied'))}>
                    Copy link
                  </MenuItem>
                  <FavItem type="space" id={space.id} close={close} />
                  <div className="menu-sep" />
                  <MenuItem icon={<Archive size={15} />} onClick={async () => {
                    close();
                    if (await confirmDialog({ title: `Archive "${space.name}"?`, message: 'Archived Spaces are hidden from the sidebar and views.', confirmText: 'Archive' }))
                      mutate(() => api.patch(`/spaces/${space.id}`, { archived: true }), 'Space archived');
                  }}>
                    Archive
                  </MenuItem>
                  <MenuItem danger icon={<Trash2 size={15} />} onClick={async () => {
                    close();
                    if (
                      await confirmDialog({
                        title: `Delete "${space.name}"?`,
                        message: 'The Space, its Folders, Lists and tasks move to the Trash. You can restore them for 30 days.',
                        confirmText: 'Delete',
                        danger: true,
                      })
                    ) {
                      await mutate(() => api.del(`/spaces/${space.id}`), 'Space deleted');
                      queryClient.invalidateQueries({ queryKey: ['tasks'] });
                      navigate('/home');
                    }
                  }}>
                    Delete
                  </MenuItem>
                </div>
              )}
            >
              <button className="icon-btn h-6 w-6">
                <MoreHorizontal size={14} />
              </button>
            </Popover>
            <Popover
              render={({ close }) => (
                <div className="menu w-[200px]">
                  <div className="menu-label">Create</div>
                  <MenuItem icon={<ListIcon size={15} />} onClick={() => (close(), onCreate('list', null))}>
                    List
                  </MenuItem>
                  <MenuItem icon={<FolderIcon size={15} />} onClick={() => (close(), onCreate('folder'))}>
                    Folder
                  </MenuItem>
                  <MenuItem
                    icon={<Zap size={15} />}
                    onClick={async () => {
                      close();
                      let listId = '';
                      await mutate(async () => {
                        listId = (await api.post<{ list: { id: string } }>('/sprint-folders', { spaceId: space.id, name: 'Sprints', days: 14 })).list.id;
                      }, 'Sprint folder created');
                      if (listId) navigate(`/l/${listId}`);
                    }}
                  >
                    Sprint folder
                  </MenuItem>
                  <Popover placement="right-start" render={() => <TemplateMenu type="list" target={{ spaceId: space.id }} />}>
                    <button className="menu-item">
                      <LayoutTemplate size={15} className="text-fg-muted" /> <span className="flex-1">List from template</span> <ChevronRight size={13} className="text-fg-faint" />
                    </button>
                  </Popover>
                  <Popover placement="right-start" render={() => <TemplateMenu type="folder" target={{ spaceId: space.id }} />}>
                    <button className="menu-item">
                      <LayoutTemplate size={15} className="text-fg-muted" /> <span className="flex-1">Folder from template</span> <ChevronRight size={13} className="text-fg-faint" />
                    </button>
                  </Popover>
                  <MenuItem
                    icon={<FileText size={15} />}
                    onClick={async () => {
                      close();
                      const d = await createDoc(wd!.ws.id, { spaceId: space.id });
                      if (d) navigate(`/docs/${d.id}`);
                    }}
                  >
                    Doc
                  </MenuItem>
                </div>
              )}
            >
              <button className="icon-btn h-6 w-6">
                <Plus size={14} />
              </button>
            </Popover>
          </>
          )
        }
      />
      {open && (
        <div className="space-y-px">
          {space.folders.map((f) => (
            <FolderNode key={f.id} folder={f} onCreate={onCreate} onStatuses={onStatuses} />
          ))}
          {space.lists.map((l) => (
            <ListNode key={l.id} list={l} depth={1} onStatuses={onStatuses} />
          ))}
          {!space.folders.length && !space.lists.length && (
            <button onClick={() => onCreate('list', null)} className="flex h-7 w-full items-center gap-2 rounded-md pl-10 text-xs text-fg-faint hover:bg-hover hover:text-fg-muted">
              <Plus size={13} /> Create List
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FolderNode({
  folder,
  onCreate,
  onStatuses,
}: {
  folder: Folder;
  onCreate: (kind: CreateKind, folderId?: string | null) => void;
  onStatuses: (t: { type: 'space' | 'list'; id: string }) => void;
}) {
  const { expanded, setExpanded } = useUI();
  const open = expanded[folder.id] ?? true;
  return (
    <div>
      <TreeLink
        to={`/f/${folder.id}`}
        icon={open ? <FolderOpen size={15} className="text-fg-muted" /> : <FolderIcon size={15} className="text-fg-muted" />}
        label={folder.name}
        depth={1}
        chevron={open ? 'open' : 'closed'}
        onChevron={() => setExpanded(folder.id, !open)}
        actions={
          <>
            <Popover
              render={({ close }) => (
                <div className="menu w-[220px]">
                  <MenuItem icon={<Pencil size={15} />} onClick={async () => {
                    close();
                    const name = await promptDialog({ title: 'Rename Folder', defaultValue: folder.name });
                    if (name) mutate(() => api.patch(`/folders/${folder.id}`, { name }));
                  }}>
                    Rename
                  </MenuItem>
                  <MenuItem icon={<Link2 size={15} />} onClick={() => (close(), copyToClipboard(`${location.origin}/f/${folder.id}`), toast.success('Link copied'))}>
                    Copy link
                  </MenuItem>
                  <MenuItem icon={<LayoutTemplate size={15} />} onClick={() => (close(), saveAsTemplate('folder', folder.id, folder.name))}>
                    Save as template
                  </MenuItem>
                  <MenuItem icon={<Zap size={15} />} onClick={() => (close(), mutate(() => api.post(`/folders/${folder.id}/sprints`, {}), 'Next sprint created'))}>
                    {folder.sprint ? 'New sprint' : 'Turn into Sprint folder'}
                  </MenuItem>
                  <Popover placement="right-start" render={() => <TemplateMenu type="list" target={{ spaceId: folder.spaceId, folderId: folder.id }} />}>
                    <button className="menu-item">
                      <LayoutTemplate size={15} className="text-fg-muted" /> <span className="flex-1">List from template</span> <ChevronRight size={13} className="text-fg-faint" />
                    </button>
                  </Popover>
                  <FavItem type="folder" id={folder.id} close={close} />
                  <div className="menu-sep" />
                  <MenuItem danger icon={<Trash2 size={15} />} onClick={async () => {
                    close();
                    if (await confirmDialog({ title: `Delete "${folder.name}"?`, message: 'The Folder and its Lists and tasks move to the Trash for 30 days.', confirmText: 'Delete', danger: true }))
                      mutate(() => api.del(`/folders/${folder.id}`), 'Folder deleted');
                  }}>
                    Delete
                  </MenuItem>
                </div>
              )}
            >
              <button className="icon-btn h-6 w-6">
                <MoreHorizontal size={14} />
              </button>
            </Popover>
            <Tooltip content="Create List">
              <button className="icon-btn h-6 w-6" onClick={() => onCreate('list', folder.id)}>
                <Plus size={14} />
              </button>
            </Tooltip>
          </>
        }
      />
      {open && folder.lists.map((l) => <ListNode key={l.id} list={l} depth={2} onStatuses={onStatuses} />)}
    </div>
  );
}

function ListNode({ list, depth, onStatuses }: { list: List; depth: number; onStatuses: (t: { type: 'space' | 'list'; id: string }) => void }) {
  const wd = useWorkspace();
  const navigate = useNavigate();
  return (
    <TreeLink
      to={`/l/${list.id}`}
      icon={
        list.sprintStart ? (
          <Zap size={12} className={cn(list.sprintEnd && new Date(list.sprintEnd) < new Date() ? 'text-fg-faint' : 'text-[#F8AE00]')} />
        ) : (
          <span className="h-2 w-2 rounded-full" style={{ background: list.color || 'var(--fg-faint)' }} />
        )
      }
      label={list.name}
      depth={depth}
      count={list.taskCount}
      actions={
        <Popover
          render={({ close }) => (
            <div className="menu w-[230px]">
              <MenuItem icon={<Pencil size={15} />} onClick={async () => {
                close();
                const name = await promptDialog({ title: 'Rename List', defaultValue: list.name });
                if (name) mutate(() => api.patch(`/lists/${list.id}`, { name }));
              }}>
                Rename
              </MenuItem>
              <MenuItem icon={<LayoutTemplate size={15} />} onClick={() => (close(), saveAsTemplate('list', list.id, list.name))}>
                Save as template
              </MenuItem>
              <Popover
                placement="right-start"
                render={({ close: c2 }) => (
                  <div className="menu w-auto">
                    <ColorSwatches value={list.color} onChange={(color) => (c2(), close(), mutate(() => api.patch(`/lists/${list.id}`, { color })))} />
                  </div>
                )}
              >
                <button className="menu-item">
                  <Palette size={15} className="text-fg-muted" /> <span className="flex-1">Color</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              <MenuItem icon={<CircleDot size={15} />} onClick={() => (close(), onStatuses({ type: 'list', id: list.id }))}>
                List statuses
              </MenuItem>
              <Popover
                placement="right-start"
                render={({ close: c2 }) => (
                  <div className="menu w-[220px]">
                    <div className="menu-label">Move to</div>
                    {wd?.spaces.map((s) => (
                      <div key={s.id}>
                        <MenuItem icon={<SpaceIcon name={s.name} color={s.color} size={16} />} onClick={() => (c2(), close(), mutate(() => api.patch(`/lists/${list.id}`, { spaceId: s.id, folderId: null }), 'List moved'))}>
                          {s.name}
                        </MenuItem>
                        {s.folders.map((f) => (
                          <MenuItem key={f.id} className="pl-7" icon={<FolderIcon size={13} />} onClick={() => (c2(), close(), mutate(() => api.patch(`/lists/${list.id}`, { spaceId: s.id, folderId: f.id }), 'List moved'))}>
                            {f.name}
                          </MenuItem>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              >
                <button className="menu-item">
                  <Copy size={15} className="text-fg-muted" /> <span className="flex-1">Move</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              <MenuItem icon={<Link2 size={15} />} onClick={() => (close(), copyToClipboard(`${location.origin}/l/${list.id}`), toast.success('Link copied'))}>
                Copy link
              </MenuItem>
              <FavItem type="list" id={list.id} close={close} />
              <div className="menu-sep" />
              <MenuItem icon={<Archive size={15} />} onClick={() => (close(), mutate(() => api.patch(`/lists/${list.id}`, { archived: true }), 'List archived'))}>
                Archive
              </MenuItem>
              <MenuItem danger icon={<Trash2 size={15} />} onClick={async () => {
                close();
                if (await confirmDialog({ title: `Delete "${list.name}"?`, message: 'The List and its tasks move to the Trash for 30 days.', confirmText: 'Delete', danger: true })) {
                  await mutate(() => api.del(`/lists/${list.id}`), 'List deleted');
                  queryClient.invalidateQueries({ queryKey: ['tasks'] });
                  if (window.location.pathname.startsWith(`/l/${list.id}`)) navigate('/home');
                }
              }}>
                Delete
              </MenuItem>
            </div>
          )}
        >
          <button className="icon-btn h-6 w-6">
            <MoreHorizontal size={14} />
          </button>
        </Popover>
      }
    />
  );
}

function FavoriteRow({ fav }: { fav: Favorite }) {
  const wd = useWorkspace();
  const openTask = useUI((s) => s.openTask);
  if (!wd) return null;
  let to = '';
  let label = fav.meta?.name ?? '';
  let icon: ReactNode = <Star size={14} className="text-fg-faint" />;
  switch (fav.type) {
    case 'list': {
      const l = wd.listMap.get(fav.entityId);
      if (!l) return null;
      to = `/l/${l.id}`;
      label = l.name;
      icon = <span className="h-2 w-2 rounded-full" style={{ background: l.color || 'var(--fg-faint)' }} />;
      break;
    }
    case 'folder': {
      const f = wd.folderMap.get(fav.entityId);
      if (!f) return null;
      to = `/f/${f.id}`;
      label = f.name;
      icon = <FolderIcon size={14} className="text-fg-muted" />;
      break;
    }
    case 'space': {
      const s = wd.spaceMap.get(fav.entityId);
      if (!s) return null;
      to = `/s/${s.id}`;
      label = s.name;
      icon = <SpaceIcon name={s.name} color={s.color} size={16} />;
      break;
    }
    case 'doc':
      to = `/docs/${fav.entityId}`;
      label = label || 'Untitled';
      icon = <span className="text-[13px]">{fav.meta?.icon || '📄'}</span>;
      break;
    case 'dashboard':
      to = `/dashboards/${fav.entityId}`;
      icon = <LayoutDashboard size={14} className="text-fg-muted" />;
      break;
    case 'goal':
      to = `/goals/${fav.entityId}`;
      icon = <Target size={14} style={{ color: fav.meta?.color }} />;
      break;
    case 'task':
      return (
        <button onClick={() => openTask(fav.entityId)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: fav.meta?.color }} />
          <span className="truncate">{label}</span>
        </button>
      );
  }
  if (!label) return null;
  return <TreeLink to={to} icon={icon} label={label} depth={0} />;
}

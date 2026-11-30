import { FEATURES } from '../../lib/features';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckSquare,
  Clock,
  FileText,
  Folder,
  Home,
  Inbox,
  LayoutDashboard,
  ListIcon,
  MessageCircle,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Target,
  History,
  Presentation,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import { useUI } from '../../store/ui';
import type { SearchResults } from '../../lib/types';
import { cn, customId, isDone } from '../../lib/utils';
import { Modal } from '../ui/Modal';
import { Avatar } from '../ui/Avatar';
import { SpaceIcon, StatusDot } from '../ui/misc';
import { createDoc } from '../../lib/docs';

interface Item {
  id: string;
  section: string;
  icon: ReactNode;
  label: string;
  hint?: ReactNode;
  run: () => void;
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function CommandPalette() {
  const { commandOpen, setCommandOpen, openTask, openCreateTask, theme, setTheme, recents } = useUI();
  const wd = useWorkspace();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q.trim(), 150);
  const listRef = useRef<HTMLDivElement>(null);
  const { data: results } = useQuery({
    queryKey: ['search', wd?.ws.id, debounced],
    queryFn: () => api.get<SearchResults>(`/search?workspaceId=${wd!.ws.id}&q=${encodeURIComponent(debounced)}`),
    enabled: commandOpen && !!debounced && !!wd,
    placeholderData: (prev) => prev,
  });

  useEffect(() => {
    if (commandOpen) {
      setQ('');
      setActive(0);
    }
  }, [commandOpen]);

  const close = () => setCommandOpen(false);
  const go = (path: string) => () => (close(), navigate(path));

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const nav: Item[] = [
      { id: 'nav-home', section: 'Navigation', icon: <Home size={15} />, label: 'Home', run: go('/home') },
      { id: 'nav-inbox', section: 'Navigation', icon: <Inbox size={15} />, label: 'Inbox', run: go('/inbox') },
      ...(FEATURES.chat ? [{ id: 'nav-chat', section: 'Navigation', icon: <MessageCircle size={15} />, label: 'Chat', run: go('/chat') }] : []),
      { id: 'nav-docs', section: 'Navigation', icon: <FileText size={15} />, label: 'Docs', run: go('/docs') },
      { id: 'nav-dash', section: 'Navigation', icon: <LayoutDashboard size={15} />, label: 'Dashboards', run: go('/dashboards') },
      { id: 'nav-wb', section: 'Navigation', icon: <Presentation size={15} />, label: 'Whiteboards', run: go('/whiteboards') },
      { id: 'nav-goals', section: 'Navigation', icon: <Target size={15} />, label: 'Goals', run: go('/goals') },
      { id: 'nav-time', section: 'Navigation', icon: <Clock size={15} />, label: 'Timesheets', run: go('/timesheets') },
      { id: 'nav-settings', section: 'Navigation', icon: <Settings size={15} />, label: 'Settings', run: go('/settings/profile') },
    ];
    const actions: Item[] = [
      { id: 'act-task', section: 'Actions', icon: <Plus size={15} />, label: 'Create task', hint: <span className="kbd">T</span>, run: () => (close(), openCreateTask({})) },
      {
        id: 'act-doc',
        section: 'Actions',
        icon: <FileText size={15} />,
        label: 'Create doc',
        run: async () => {
          close();
          const d = await createDoc(wd!.ws.id);
          if (d) navigate(`/docs/${d.id}`);
        },
      },
      {
        id: 'act-theme',
        section: 'Actions',
        icon: theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />,
        label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        run: () => (close(), setTheme(theme === 'dark' ? 'light' : 'dark')),
      },
    ];
    const term = q.trim().toLowerCase();
    if (!term) {
      for (const r of recents.slice(0, 6)) {
        out.push({
          id: `recent-${r.type}-${r.id}`,
          section: 'Recent',
          icon: <History size={15} />,
          label: r.name,
          hint: <span className="text-xs capitalize text-fg-faint">{r.type}</span>,
          run: () => {
            close();
            if (r.type === 'task') openTask(r.id);
            else navigate(r.type === 'list' ? `/l/${r.id}` : r.type === 'folder' ? `/f/${r.id}` : r.type === 'space' ? `/s/${r.id}` : `/${r.type}s/${r.id}`);
          },
        });
      }
      return [...out, ...actions, ...nav];
    }
    const match = (s: string) => s.toLowerCase().includes(term);
    out.push(...actions.filter((a) => match(a.label)), ...nav.filter((n) => match(n.label)));
    if (results) {
      for (const t of results.tasks)
        out.push({
          id: `task-${t.id}`,
          section: 'Tasks',
          icon: <StatusDot color={t.status.color} done={isDone(t.status.type)} />,
          label: t.name,
          hint: (
            <span className="flex items-center gap-1.5 text-xs text-fg-faint">
              <span className="font-mono">{customId(wd?.ws.prefix, t.seq)}</span>· {t.list.name}
            </span>
          ),
          run: () => (close(), openTask(t.id)),
        });
      for (const l of results.lists)
        out.push({
          id: `list-${l.id}`,
          section: 'Lists',
          icon: <ListIcon size={15} style={{ color: l.color || undefined }} />,
          label: l.name,
          hint: <span className="text-xs text-fg-faint">{l.space.name}</span>,
          run: go(`/l/${l.id}`),
        });
      for (const f of results.folders)
        out.push({ id: `folder-${f.id}`, section: 'Folders', icon: <Folder size={15} />, label: f.name, hint: <span className="text-xs text-fg-faint">{f.space.name}</span>, run: go(`/f/${f.id}`) });
      for (const s of results.spaces)
        out.push({ id: `space-${s.id}`, section: 'Spaces', icon: <SpaceIcon name={s.name} color={s.color} size={16} />, label: s.name, run: go(`/s/${s.id}`) });
      for (const d of results.docs)
        out.push({ id: `doc-${d.id}`, section: 'Docs', icon: <span>{d.icon || '📄'}</span>, label: d.title || 'Untitled', run: go(`/docs/${d.id}`) });
      for (const p of results.people)
        out.push({
          id: `person-${p.id}`,
          section: 'People',
          icon: <Avatar user={p} size="xs" tooltip={false} />,
          label: p.name,
          hint: <span className="text-xs text-fg-faint">{p.email}</span>,
          run: go(`/settings/members`),
        });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, results, recents, theme, wd]);

  useEffect(() => setActive(0), [q, results]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[active]?.run();
    }
  };

  let lastSection = '';
  return (
    <Modal open={commandOpen} onClose={close} width={640} className="overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search size={17} className="text-fg-faint" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder="Search tasks, lists, docs, people… or type a command"
          className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-fg-faint"
        />
        <span className="kbd">Esc</span>
      </div>
      <div ref={listRef} className="max-h-[420px] overflow-y-auto p-2">
        {items.map((item, i) => {
          const header = item.section !== lastSection ? item.section : null;
          lastSection = item.section;
          return (
            <div key={item.id}>
              {header && <div className="menu-label">{header}</div>}
              <button
                data-idx={i}
                onMouseMove={() => setActive(i)}
                onClick={item.run}
                className={cn('flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[13px]', i === active ? 'bg-hover' : '')}
              >
                <span className="flex w-5 justify-center text-fg-muted">{item.icon}</span>
                <span className="flex-1 truncate">{item.label}</span>
                {item.hint}
              </button>
            </div>
          );
        })}
        {q && !items.length && (
          <div className="py-10 text-center text-[13px] text-fg-muted">
            <CheckSquare className="mx-auto mb-2 text-fg-faint" />
            No results for “{q}”
          </div>
        )}
      </div>
      <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-fg-faint">
        <span>
          <span className="kbd">↑</span> <span className="kbd">↓</span> to navigate
        </span>
        <span>
          <span className="kbd">Enter</span> to select
        </span>
      </div>
    </Modal>
  );
}

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'light' | 'dark' | 'system';

export interface CreateTaskDefaults {
  listId?: string;
  parentId?: string;
  statusName?: string;
  dueDate?: string | null;
  startDate?: string | null;
  priority?: number | null;
  assigneeIds?: string[];
  name?: string;
  description?: string;
}

export interface RecentItem {
  type: 'task' | 'list' | 'folder' | 'space' | 'doc' | 'dashboard' | 'goal';
  id: string;
  name: string;
  color?: string | null;
  at: number;
}

interface UIState {
  workspaceId: string | null;
  setWorkspaceId: (id: string | null) => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /** Phone layout: the sidebar opens as a drawer. */
  mobileNav: boolean;
  setMobileNav: (v: boolean) => void;
  sidebarWidth: number;
  setSidebarWidth: (w: number) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  taskId: string | null;
  openTask: (id: string | null) => void;
  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;
  createTask: CreateTaskDefaults | null;
  openCreateTask: (defaults?: CreateTaskDefaults) => void;
  closeCreateTask: () => void;
  recents: RecentItem[];
  pushRecent: (item: Omit<RecentItem, 'at'>) => void;
  expanded: Record<string, boolean>;
  setExpanded: (id: string, v: boolean) => void;
  lastViews: Record<string, string>;
  setLastView: (location: string, viewId: string) => void;
}

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      workspaceId: null,
      setWorkspaceId: (workspaceId) => set({ workspaceId }),
      sidebarCollapsed: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      mobileNav: false,
      setMobileNav: (v) => set({ mobileNav: v }),
      sidebarWidth: 260,
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
      theme: 'light',
      setTheme: (theme) => set({ theme }),
      taskId: null,
      openTask: (taskId) => set({ taskId }),
      commandOpen: false,
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      createTask: null,
      openCreateTask: (defaults = {}) => set({ createTask: defaults }),
      closeCreateTask: () => set({ createTask: null }),
      recents: [],
      pushRecent: (item) =>
        set((s) => ({
          recents: [{ ...item, at: Date.now() }, ...s.recents.filter((r) => !(r.id === item.id && r.type === item.type))].slice(0, 20),
        })),
      expanded: {},
      setExpanded: (id, v) => set((s) => ({ expanded: { ...s.expanded, [id]: v } })),
      lastViews: {},
      setLastView: (location, viewId) => set((s) => ({ lastViews: { ...s.lastViews, [location]: viewId } })),
    }),
    {
      name: 'renwu-ui',
      partialize: (s) => ({
        workspaceId: s.workspaceId,
        sidebarCollapsed: s.sidebarCollapsed,
        sidebarWidth: s.sidebarWidth,
        theme: s.theme,
        recents: s.recents,
        expanded: s.expanded,
        lastViews: s.lastViews,
      }),
    },
  ),
);

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

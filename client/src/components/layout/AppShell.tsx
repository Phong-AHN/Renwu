import { useIsMobile } from '../../lib/useMediaQuery';
import { Suspense, useEffect, useRef } from 'react';
import { Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../store/auth';
import { applyTheme, useUI } from '../../store/ui';
import { connectSocket, disconnectSocket, getSocket } from '../../lib/api';
import { useBootstrap, useWorkspaces } from '../../lib/hooks';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { TaskModal } from '../task/TaskModal';
import { CreateTaskModal } from '../task/CreateTaskModal';
import { CommandPalette } from './CommandPalette';
import { DialogHost } from '../ui/Modal';
import { SaveTemplateHost } from '../library/Templates';
import { PageLoader } from '../ui/misc';
import { syncPush } from '../../lib/push';

export function AppShell() {
  const isMobile = useIsMobile();
  const mobileNav = useUI((st) => st.mobileNav);
  const setMobileNav = useUI((st) => st.setMobileNav);
  const where = useLocation().pathname;
  // Navigating from the drawer closes it.
  useEffect(() => {
    setMobileNav(false);
  }, [where, setMobileNav]);
  const token = useAuth((s) => s.token);
  // A device that already allows notifications follows whoever signs in on it.
  useEffect(() => {
    if (token) void syncPush();
  }, [token]);
  const { workspaceId, setWorkspaceId, theme, taskId, openTask } = useUI();
  const { data: workspaces } = useWorkspaces();
  const { data: bootstrap, isError } = useBootstrap();
  const [params, setParams] = useSearchParams();
  const location = useLocation();

  // Pick a valid workspace.
  useEffect(() => {
    if (!workspaces?.length) return;
    if (!workspaceId || !workspaces.some((w) => w.id === workspaceId)) setWorkspaceId(workspaces[0].id);
  }, [workspaces, workspaceId, setWorkspaceId]);

  useEffect(() => {
    if (isError && workspaces?.length) setWorkspaceId(workspaces[0].id);
  }, [isError, workspaces, setWorkspaceId]);

  // Realtime connection.
  useEffect(() => {
    if (!token) return;
    connectSocket(token);
    return () => disconnectSocket();
  }, [token]);
  useEffect(() => {
    if (workspaceId) getSocket()?.emit('workspace:join', workspaceId);
  }, [workspaceId]);

  // Theme.
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => applyTheme('system');
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [theme]);

  // Keep the task modal in sync with ?task= in the URL (deep links + back button).
  const urlTask = params.get('task');
  const lastSynced = useRef<string | null>(null);
  useEffect(() => {
    if (urlTask !== lastSynced.current) {
      lastSynced.current = urlTask;
      if (urlTask !== taskId) openTask(urlTask);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTask]);
  useEffect(() => {
    if (location.pathname.startsWith('/t/')) return;
    if (taskId === urlTask) return;
    lastSynced.current = taskId;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (taskId) next.set('task', taskId);
        else next.delete('task');
        return next;
      },
      { replace: false },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useUI.getState().setCommandOpen(!useUI.getState().commandOpen);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[data-modal]') || document.querySelector('[data-popover]')) return;
      if (e.key === 't') {
        e.preventDefault();
        useUI.getState().openCreateTask({});
      } else if (e.key === '[') {
        useUI.getState().toggleSidebar();
      } else if (e.key === '/') {
        e.preventDefault();
        useUI.getState().setCommandOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Topbar />
      <div className="flex min-h-0 flex-1">
        {isMobile ? (
          mobileNav && (
            <div className="fixed inset-0 top-12 z-40 flex animate-fade">
              <Sidebar drawer />
              <button aria-label="Close menu" className="flex-1 bg-[#0f0d1a]/45" onClick={() => setMobileNav(false)} />
            </div>
          )
        ) : (
          <Sidebar />
        )}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-app">
          {bootstrap ? (
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          ) : (
            <PageLoader />
          )}
        </main>
      </div>
      {bootstrap && (
        <>
          <TaskModal />
          <CreateTaskModal />
          <CommandPalette />
        </>
      )}
      <DialogHost />
      <SaveTemplateHost />
    </div>
  );
}

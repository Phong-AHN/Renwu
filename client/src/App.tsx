import { FEATURES } from './lib/features';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import { AppShell } from './components/layout/AppShell';
import { PageLoader } from './components/ui/misc';
import LoginPage from './pages/Login';
import HomePage from './pages/Home';
import LocationPage from './pages/LocationPage';

const InboxPage = lazy(() => import('./pages/Inbox'));
const TaskPage = lazy(() => import('./pages/TaskPage'));
const DocsPage = lazy(() => import('./pages/Docs'));
const DocPage = lazy(() => import('./pages/DocPage'));
const WhiteboardsPage = lazy(() => import('./pages/Whiteboards'));
const WhiteboardPage = lazy(() => import('./pages/WhiteboardPage'));
const DashboardsPage = lazy(() => import('./pages/Dashboards'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const GoalsPage = lazy(() => import('./pages/Goals'));
const GoalPage = lazy(() => import('./pages/GoalPage'));
const ChatPage = lazy(() => import('./pages/Chat'));
const TimesheetsPage = lazy(() => import('./pages/Timesheets'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const TrashPage = lazy(() => import('./pages/Trash'));
const PublicDoc = lazy(() => import('./pages/PublicView').then((m) => ({ default: m.PublicDoc })));
const PublicTask = lazy(() => import('./pages/PublicView').then((m) => ({ default: m.PublicTask })));
const PublicForm = lazy(() => import('./pages/PublicView').then((m) => ({ default: m.PublicForm })));
const PublicViewPage = lazy(() => import('./pages/PublicView').then((m) => ({ default: m.PublicViewPage })));

function RequireAuth({ children }: { children: React.ReactNode }) {
  const token = useAuth((s) => s.token);
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  const token = useAuth((s) => s.token);
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/p/doc/:token" element={<PublicDoc />} />
        <Route path="/p/task/:token" element={<PublicTask />} />
        <Route path="/p/form/:token" element={<PublicForm />} />
        <Route path="/p/view/:token" element={<PublicViewPage />} />
        <Route path="/login" element={token ? <Navigate to="/home" replace /> : <LoginPage mode="login" />} />
        <Route path="/register" element={token ? <Navigate to="/home" replace /> : <LoginPage mode="register" />} />
        <Route path="/forgot-password" element={<LoginPage mode="forgot" />} />
        <Route path="/reset-password" element={<LoginPage mode="reset" />} />
        <Route
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/home" replace />} />
          <Route path="home" element={<HomePage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="everything/:viewId?" element={<LocationPage type="workspace" />} />
          <Route path="s/:id/:viewId?" element={<LocationPage type="space" />} />
          <Route path="f/:id/:viewId?" element={<LocationPage type="folder" />} />
          <Route path="l/:id/:viewId?" element={<LocationPage type="list" />} />
          <Route path="t/:taskId" element={<TaskPage />} />
          <Route path="docs" element={<DocsPage />} />
          <Route path="docs/:id" element={<DocPage />} />
          <Route path="whiteboards" element={<WhiteboardsPage />} />
          <Route path="whiteboards/:id" element={<WhiteboardPage />} />
          <Route path="dashboards" element={<DashboardsPage />} />
          <Route path="dashboards/:id" element={<DashboardPage />} />
          <Route path="goals" element={<GoalsPage />} />
          <Route path="goals/:id" element={<GoalPage />} />
          <Route path="chat/:channelId?" element={FEATURES.chat ? <ChatPage /> : <Navigate to="/home" replace />} />
          <Route path="timesheets" element={<TimesheetsPage />} />
          <Route path="settings/:tab?" element={<SettingsPage />} />
          <Route path="trash" element={<TrashPage />} />
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

import { downloadCsv } from '../lib/csv';
import { format } from 'date-fns';
import { AutomationsModal } from '../components/library/Automations';
import { PublicLinkPanel } from '../components/library/DocExtras';
import { CsvImportModal } from '../components/views/CsvImport';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Activity, BarChart3, CalendarDays, ChevronDown, ChevronRight, GanttChart, Kanban, Layers, List as ListIcon, MoreHorizontal, Pencil, Plus, Star, Table2, Trash2, Users, Copy, Folder, Archive, Zap, AlignLeft, UsersRound, Network, ClipboardList, Globe, Download, Upload, Map as MapIcon, Lock, Pin } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, errorMessage, queryClient } from '../lib/api';
import { useMe, useTasks, useViews, useWorkspace } from '../lib/hooks';
import type { Location, LocationType, View, ViewConfig, ViewType, Task } from '../lib/types';
import { filterTasks, type ViewContext } from '../lib/taskView';
import { cn, isDone, customId, fieldText } from '../lib/utils';
import { useUI } from '../store/ui';
import { MenuItem, Popover } from '../components/ui/Popover';
import { EmptyState, PageLoader, SpaceIcon } from '../components/ui/misc';
import { confirmDialog, promptDialog } from '../components/ui/Modal';
import { ViewToolbar } from '../components/views/ViewToolbar';
import { ListView } from '../components/views/ListView';
import { BoardView } from '../components/views/BoardView';
import { CalendarView } from '../components/views/CalendarView';
import { GanttView } from '../components/views/GanttView';
import { TableView } from '../components/views/TableView';
import { WorkloadView } from '../components/views/WorkloadView';
import { ActivityView, EmbedView, MindMapView, TeamView, TimelineView } from '../components/views/MoreViews';
import { FormView } from '../components/views/FormView';
// Leaflet is only loaded when a Map view is opened.
const MapView = lazy(() => import('../components/views/MapView'));

export const VIEW_TYPES: { type: ViewType; label: string; icon: React.ReactNode; hint: string }[] = [
  { type: 'list', label: 'List', icon: <ListIcon size={15} />, hint: 'Track tasks, bugs, people & more' },
  { type: 'board', label: 'Board', icon: <Kanban size={15} />, hint: 'Move tasks between columns' },
  { type: 'calendar', label: 'Calendar', icon: <CalendarDays size={15} />, hint: 'Plan, schedule & delegate' },
  { type: 'gantt', label: 'Gantt', icon: <GanttChart size={15} />, hint: 'Plan dependencies & time' },
  { type: 'table', label: 'Table', icon: <Table2 size={15} />, hint: 'Structured spreadsheet view' },
  { type: 'workload', label: 'Workload', icon: <BarChart3 size={15} />, hint: "Visualize your team's capacity" },
  { type: 'timeline', label: 'Timeline', icon: <AlignLeft size={15} />, hint: 'Who is doing what, when' },
  { type: 'team', label: 'Team', icon: <UsersRound size={15} />, hint: 'Everyone’s work at a glance' },
  { type: 'activity', label: 'Activity', icon: <Activity size={15} />, hint: 'Everything that happened here' },
  { type: 'mindmap', label: 'Mind map', icon: <Network size={15} />, hint: 'Tasks and subtasks as a tree' },
  { type: 'form', label: 'Form', icon: <ClipboardList size={15} />, hint: 'Collect requests as tasks' },
  { type: 'embed', label: 'Embed', icon: <Globe size={15} />, hint: 'Any web page beside your tasks' },
  { type: 'map', label: 'Map', icon: <MapIcon size={15} />, hint: 'Tasks pinned by their Location' },
];
const viewIcon = (t: ViewType) => VIEW_TYPES.find((v) => v.type === t)?.icon ?? <Activity size={15} />;

function useViewConfig(view: View | undefined) {
  const [config, setLocal] = useState<ViewConfig | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<Partial<ViewConfig>>({});
  useEffect(() => {
    setLocal(view ? view.config : null);
    pending.current = {};
  }, [view?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const setConfig = (patch: Partial<ViewConfig>) => {
    if (!view) return;
    setLocal((c) => ({ ...(c ?? view.config), ...patch }));
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    const id = view.id;
    timer.current = setTimeout(() => {
      const body = pending.current;
      pending.current = {};
      api.patch(`/views/${id}`, { config: body }).catch(() => undefined);
      queryClient.setQueriesData<View[]>({ queryKey: ['views'] }, (old) =>
        Array.isArray(old) ? old.map((v) => (v.id === id ? { ...v, config: { ...v.config, ...body } } : v)) : old,
      );
    }, 500);
  };
  return [config ?? view?.config ?? null, setConfig] as const;
}

export default function LocationPage({ type }: { type: LocationType }) {
  const params = useParams();
  const wd = useWorkspace()!;
  const me = useMe();
  const navigate = useNavigate();
  const { lastViews, setLastView, pushRecent, openCreateTask } = useUI();
  const id = type === 'workspace' ? wd.ws.id : params.id!;
  const loc: Location = useMemo(() => ({ type, id }), [type, id]);
  const locKey = `${type}:${id}`;
  const crumbs = wd.crumbs(loc);
  const exists = type === 'workspace' || crumbs.length > 0;
  const { name, color } = wd.locationName(loc);
  const { data: views } = useViews(exists ? loc : null);
  const [search, setSearch] = useState('');
  const [automating, setAutomating] = useState(false);
  const [importing, setImporting] = useState(false);
  const visibleRef = useRef<Task[]>([]);

  const viewId = params.viewId ?? lastViews[locKey];
  const view = views?.find((v) => v.id === viewId) ?? views?.find((v) => v.isDefault) ?? views?.[0];
  const [newPrivate, setNewPrivate] = useState(false);
  const [config, setConfig] = useViewConfig(view);
  const { data: tasks, isLoading } = useTasks(exists ? loc : null, { archived: !!config?.showArchived });

  useEffect(() => {
    if (view) setLastView(locKey, view.id);
  }, [view?.id, locKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (type !== 'workspace' && exists) pushRecent({ type, id, name, color });
  }, [id, name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setSearch(''), [id]);

  const ctx: ViewContext = useMemo(
    () => ({
      userId: me.id,
      search,
      statuses: wd.statusesForLocation(loc),
      members: wd.members,
      tags: wd.tags,
      lists: wd.listsInLocation(loc),
      fields: wd.fieldsForLocation(loc),
    }),
    [wd, loc, me.id, search],
  );
  const all = useMemo(() => tasks ?? [], [tasks]);
  /** Export the tasks of the current view (filters applied) with its columns. */
  const exportCsv = () => {
    const rows = visibleRef.current;
    const fieldsHere = wd.fieldsForLocation(loc);
    const header = ['ID', 'Name', 'Status', 'Priority', 'Assignees', 'Start date', 'Due date', 'Tags', 'List', 'Time estimate (min)', 'Time tracked (h)', 'Sprint points', 'Parent', 'Created', ...fieldsHere.map((f) => f.name)];
    const prio = ['', 'Urgent', 'High', 'Normal', 'Low'];
    const fmtField = (f: (typeof fieldsHere)[number], v: unknown) =>
      v === null || v === undefined ? '' : f.type === 'dropdown' ? (f.config.options ?? []).find((o) => o.id === v)?.name ?? '' : f.type === 'labels' && Array.isArray(v) ? v.map((x) => (f.config.options ?? []).find((o) => o.id === x)?.name ?? x).join(', ') : Array.isArray(v) ? v.join(', ') : fieldText(v);
    downloadCsv(`${wd.locationName(loc).name}.csv`, [
      header,
      ...rows.map((t) => [
        customId(wd.ws.prefix, t.seq),
        t.name,
        t.status.name,
        prio[t.priority ?? 0] ?? '',
        t.assignees.map((a) => a.name).join(', '),
        t.startDate ? new Date(t.startDate).toISOString().slice(0, 10) : '',
        t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : '',
        t.tags.map((g) => g.name).join(', '),
        t.list.name,
        t.timeEstimate ?? '',
        t.timeSpent ? (t.timeSpent / 3600).toFixed(2) : '',
        t.points ?? '',
        t.parentId ? (all.find((p) => p.id === t.parentId)?.name ?? '') : '',
        t.createdAt.slice(0, 10),
        ...fieldsHere.map((f) => fmtField(f, t.fields[f.id])),
      ]),
    ]);
  };
  const visible = useMemo(() => (config ? filterTasks(all, config, ctx) : all), [all, config, ctx]);
  visibleRef.current = visible;

  if (!exists) {
    return <EmptyState icon={<Layers />} title="Location not found" description="It may have been deleted or moved to another workspace." action={<Link to="/home" className="btn btn-primary">Go home</Link>} />;
  }

  const basePath = type === 'workspace' ? '/everything' : `/${type[0]}/${id}`;
  const fav = wd.favorites.find((f) => f.type === type && f.entityId === id);
  const toggleFav = async () => {
    await (fav ? api.del(`/favorites/${fav.id}`) : api.post('/favorites', { workspaceId: wd.ws.id, type, entityId: id }));
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  };

  const addView = async (t: (typeof VIEW_TYPES)[number]) => {
    try {
      const v = await api.post<View>('/views', {
        parentType: type,
        parentId: id,
        name: t.label,
        type: t.type,
        config: t.type === 'table' ? { columns: ['assignees', 'status', 'dueDate', 'priority', 'tags', 'timeEstimate'] } : undefined,
        private: newPrivate || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ['views', type, id] });
      navigate(`${basePath}/${v.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const renameView = async (v: View) => {
    const n = await promptDialog({ title: 'Rename view', defaultValue: v.name });
    if (!n) return;
    await api.patch(`/views/${v.id}`, { name: n });
    queryClient.invalidateQueries({ queryKey: ['views', type, id] });
  };
  const duplicateView = async (v: View) => {
    const created = await api.post<View>('/views', { parentType: type, parentId: id, name: `${v.name} copy`, type: v.type, config: v.config });
    await queryClient.invalidateQueries({ queryKey: ['views', type, id] });
    navigate(`${basePath}/${created.id}`);
  };
  const updateView = async (v: View, patch: { private?: boolean; isDefault?: boolean }, done: string) => {
    try {
      await api.patch(`/views/${v.id}`, patch);
      await queryClient.invalidateQueries({ queryKey: ['views', type, id] });
      toast.success(done);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const deleteView = async (v: View) => {
    if (!(await confirmDialog({ title: `Delete view "${v.name}"?`, confirmText: 'Delete', danger: true }))) return;
    try {
      await api.del(`/views/${v.id}`);
      await queryClient.invalidateQueries({ queryKey: ['views', type, id] });
      navigate(basePath);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const listForNew = type === 'list' ? id : wd.listsInLocation(loc)[0]?.id;
  const description = type === 'list' ? wd.listMap.get(id)?.description : type === 'space' ? wd.spaceMap.get(id)?.description : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Title row */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <div className="flex min-w-0 items-center gap-1 text-[13px]">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            const icon =
              c.type === 'space' ? (
                <SpaceIcon name={c.name} color={c.color ?? '#7B68EE'} size={18} />
              ) : c.type === 'folder' ? (
                <Folder size={15} className="text-fg-muted" />
              ) : c.type === 'list' ? (
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color || 'var(--fg-faint)' }} />
              ) : (
                <Layers size={16} className="text-primary" />
              );
            const to = c.type === 'workspace' ? '/everything' : `/${c.type[0]}/${c.id}`;
            return (
              <span key={c.id} className="flex min-w-0 items-center gap-1">
                {i > 0 && <ChevronRight size={14} className="text-fg-faint" />}
                <Link
                  to={to}
                  className={cn('flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1 hover:bg-hover', last ? 'font-semibold text-fg' : 'text-fg-muted')}
                >
                  {icon}
                  <span className="truncate">{c.name}</span>
                </Link>
              </span>
            );
          })}
        </div>
        {type !== 'workspace' && (
          <button className="icon-btn" onClick={toggleFav} title={fav ? 'Remove from Favorites' : 'Add to Favorites'}>
            <Star size={15} className={cn(fav && 'fill-[#F8AE00] text-[#F8AE00]')} />
          </button>
        )}
        {description && <span className="hidden truncate text-xs text-fg-faint lg:block">{description}</span>}
        <div className="flex-1" />
        <span className="hidden items-center gap-1 text-xs text-fg-faint md:flex">
          <Users size={13} /> {wd.members.length}
        </span>
        {wd.role !== 'guest' && (
          <button className="btn btn-ghost btn-sm" onClick={() => setAutomating(true)} title="Automations">
            <Zap size={14} className="text-[#F8AE00]" /> <span className="hidden sm:inline">Automate</span>
          </button>
        )}
        {automating && <AutomationsModal loc={loc} onClose={() => setAutomating(false)} />}
        {importing && <CsvImportModal listId={id} onClose={() => setImporting(false)} />}
        <button className="btn btn-primary btn-sm" onClick={() => openCreateTask({ listId: listForNew })}>
          <Plus size={14} /> <span className="hidden sm:inline">Add Task</span>
        </button>
      </div>

      {type === 'list' && wd.listMap.get(id)?.sprintStart && <SprintBar listId={id} tasks={all} />}
      {/* Views row */}
      <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-3 no-scrollbar">
        {views?.map((v) => {
          const active = v.id === view?.id;
          return (
            <div key={v.id} className={cn('group relative flex h-full items-center', active && 'after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary')}>
              <button
                onClick={() => navigate(`${basePath}/${v.id}`)}
                onDoubleClick={() => renameView(v)}
                className={cn('flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap', active ? 'font-medium text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
              >
                <span className={cn(active ? 'text-primary' : 'text-fg-faint')}>{viewIcon(v.type)}</span>
                {v.name}
                {v.private && (
                  <span title="Private view — only you see it" data-private-view>
                    <Lock size={11} className="text-fg-faint" />
                  </span>
                )}
                {v.publicToken && (
                  <span title="Shared with a public link">
                    <Globe size={11} className="text-[#00B884]" />
                  </span>
                )}
              </button>
              {active && (
                <Popover
                  render={({ close }) => (
                    <div className="menu w-[190px]">
                      <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), renameView(v))}>
                        Rename
                      </MenuItem>
                      <MenuItem icon={<Copy size={14} />} onClick={() => (close(), duplicateView(v))}>
                        Duplicate view
                      </MenuItem>
                      {wd.role !== 'guest' && (
                        <>
                          <div className="menu-sep" />
                          {v.private ? (
                            <MenuItem icon={<Users size={14} />} onClick={() => (close(), updateView(v, { private: false }, 'Everyone here can see this view now'))}>
                              Share with everyone
                            </MenuItem>
                          ) : (
                            <>
                              <MenuItem icon={<Lock size={14} />} onClick={() => (close(), updateView(v, { private: true }, 'Only you can see this view now'))}>
                                Make private
                              </MenuItem>
                              <MenuItem
                                icon={<Pin size={14} className={cn(v.isDefault && 'fill-current text-primary')} />}
                                onClick={() => (close(), updateView(v, { isDefault: !v.isDefault }, v.isDefault ? 'No default view' : 'Default view for everyone'))}
                              >
                                {v.isDefault ? 'Default view ✓' : 'Set as default view'}
                              </MenuItem>
                              {type !== 'workspace' && (
                                <Popover placement="right-start" render={() => <PublicLinkPanel kind="views" id={v.id} token={v.publicToken} />}>
                                  <button className="menu-item w-full">
                                    <Globe size={14} /> Public link…
                                  </button>
                                </Popover>
                              )}
                            </>
                          )}
                        </>
                      )}
                      <MenuItem icon={<Download size={14} />} onClick={() => (close(), exportCsv())}>
                        Export to CSV
                      </MenuItem>
                      {type === 'list' && (
                        <MenuItem icon={<Upload size={14} />} onClick={() => (close(), setImporting(true))}>
                          Import CSV…
                        </MenuItem>
                      )}
                      <div className="menu-sep" />
                      <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), deleteView(v))}>
                        Delete view
                      </MenuItem>
                    </div>
                  )}
                >
                  <button className="icon-btn -ml-1 h-6 w-5">
                    <MoreHorizontal size={13} />
                  </button>
                </Popover>
              )}
            </div>
          );
        })}
        <Popover
          render={({ close }) => (
            <div className="menu w-[300px]">
              <div className="menu-label">Add view</div>
              <label className="mx-2 mb-1 flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-[12px] text-fg-muted hover:bg-hover">
                <input type="checkbox" className="accent-[#7b68ee]" checked={newPrivate} onChange={(e) => setNewPrivate(e.target.checked)} />
                <Lock size={12} /> Private view (only I see it)
              </label>
              {VIEW_TYPES.map((t) => (
                <button key={t.type} className="menu-item" onClick={() => (close(), addView(t))}>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary-soft text-primary">{t.icon}</span>
                  <span>
                    <span className="block font-medium">{t.label}</span>
                    <span className="block text-[11px] text-fg-faint">{t.hint}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        >
          <button className="ml-1 flex h-7 items-center gap-1 rounded-md px-2 text-[13px] whitespace-nowrap text-fg-muted hover:bg-hover hover:text-fg">
            <Plus size={14} /> View <ChevronDown size={12} />
          </button>
        </Popover>
      </div>

      {view && config ? (
        <>
          {!['activity', 'form', 'embed'].includes(view.type) && (
            <ViewToolbar loc={loc} viewType={view.type} config={config} setConfig={setConfig} search={search} setSearch={setSearch} />
          )}
          {config.showArchived && (
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[#F8AE00]/40 bg-[#F8AE00]/10 px-4 text-[13px] text-[#9a6c00] dark:text-[#f3c969]">
              <Archive size={14} /> Showing archived tasks — open a task's menu to unarchive it.
              <button className="ml-auto font-medium underline" onClick={() => setConfig({ showArchived: false })}>
                Back to active tasks
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1">
            {isLoading ? (
              <PageLoader />
            ) : view.type === 'board' ? (
              <BoardView loc={loc} all={all} visible={visible} config={config} setConfig={setConfig} ctx={ctx} />
            ) : view.type === 'calendar' ? (
              <CalendarView visible={visible} config={config} setConfig={setConfig} />
            ) : view.type === 'gantt' ? (
              <GanttView all={all} visible={visible} config={config} setConfig={setConfig} />
            ) : view.type === 'table' ? (
              <TableView loc={loc} all={all} visible={visible} config={config} setConfig={setConfig} ctx={ctx} />
            ) : view.type === 'workload' ? (
              <WorkloadView visible={visible} />
            ) : view.type === 'timeline' ? (
              <TimelineView visible={visible} />
            ) : view.type === 'team' ? (
              <TeamView visible={visible} />
            ) : view.type === 'activity' ? (
              <ActivityView loc={loc} />
            ) : view.type === 'mindmap' ? (
              <MindMapView loc={loc} all={all} visible={visible} />
            ) : view.type === 'form' ? (
              <FormView view={view} loc={loc} />
            ) : view.type === 'embed' ? (
              <EmbedView config={config} setConfig={setConfig} />
            ) : view.type === 'map' ? (
              <Suspense fallback={<PageLoader />}>
                <MapView loc={loc} visible={visible} config={config} setConfig={setConfig} />
              </Suspense>
            ) : (
              <ListView loc={loc} all={all} visible={visible} config={config} setConfig={setConfig} ctx={ctx} />
            )}
          </div>
        </>
      ) : (
        <PageLoader />
      )}
    </div>
  );
}

/** Summary strip for sprint Lists: dates, time left, progress and "Complete sprint". */
function SprintBar({ listId, tasks }: { listId: string; tasks: Task[] }) {
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const list = wd.listMap.get(listId)!;
  const start = new Date(list.sprintStart!);
  const end = new Date(list.sprintEnd ?? list.sprintStart!);
  const now = new Date();
  const left = Math.ceil((end.getTime() - now.getTime()) / 86400000);
  const top = tasks.filter((t) => !t.parentId && !t.archived);
  const done = top.filter((t) => isDone(t.status.type));
  const pts = top.reduce((s, t) => s + (t.points ?? 0), 0);
  const ptsDone = done.reduce((s, t) => s + (t.points ?? 0), 0);
  const ratio = pts ? ptsDone / pts : top.length ? done.length / top.length : 0;
  const complete = async () => {
    const open = top.length - done.length;
    if (!(await confirmDialog({ title: 'Complete this sprint?', message: open ? `${open} unfinished task(s) move to the next sprint.` : 'Everything is done — nice work!', confirmText: 'Complete sprint' }))) return;
    try {
      const r = await api.post<{ moved: number; nextListId: string; nextName: string }>(`/lists/${listId}/complete-sprint`);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(`Sprint completed · ${r.moved} task(s) moved to ${r.nextName}`);
      navigate(`/l/${r.nextListId}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex h-11 shrink-0 items-center gap-4 border-b border-line bg-[#F8AE00]/5 px-4 text-[13px]">
      <span className="flex items-center gap-1.5 font-semibold">
        <Zap size={14} className="text-[#F8AE00]" /> {format(start, 'MMM d')} – {format(end, 'MMM d')}
      </span>
      <span className={cn('text-xs', left < 0 ? 'font-semibold text-[#E44C4C]' : 'text-fg-muted')}>
        {now < start ? `starts in ${Math.ceil((start.getTime() - now.getTime()) / 86400000)} day(s)` : left < 0 ? `ended ${-left} day(s) ago` : left === 0 ? 'last day' : `${left} day(s) left`}
      </span>
      <div className="flex items-center gap-2">
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-hover">
          <div className="h-full rounded-full bg-[#00B884]" style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
        <span className="text-xs text-fg-muted">
          {pts ? `${ptsDone}/${pts} points` : `${done.length}/${top.length} tasks`} done
        </span>
      </div>
      <div className="flex-1" />
      <button className="btn btn-secondary btn-sm" onClick={complete}>
        Complete sprint
      </button>
    </div>
  );
}

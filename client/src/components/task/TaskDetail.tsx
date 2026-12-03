import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Archive,
  Calendar,
  Check,
  ChevronRight,
  CircleDot,
  Copy,
  Eye,
  Flag,
  Hash,
  Hourglass,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MoveRight,
  Network,
  Plus,
  Star,
  Tag as TagIcon,
  Timer,
  Trash2,
  Users,
  X,
  Settings2,
  ArrowUpRight,
  GitBranch,
  Repeat,
  LayoutTemplate,
  Merge,
  Globe,
} from 'lucide-react';
import { api, errorMessage, getSocket, onSocket, queryClient } from '../../lib/api';
import { taskActions, useMe, useTaskDetail, useWorkspace } from '../../lib/hooks';
import type { TaskDetail as TTaskDetail } from '../../lib/types';
import { cn, copyToClipboard, customId, isDone } from '../../lib/utils';

const isEmptyValue = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);
import { useUI } from '../../store/ui';
import { MenuItem, Popover, Tooltip } from '../ui/Popover';
import { Avatar, AvatarGroup } from '../ui/Avatar';
import { PageLoader, SpaceIcon } from '../ui/misc';
import { confirmDialog } from '../ui/Modal';
import { RichEditor } from '../editor/RichEditor';
import { AssigneeControl, DateControl, EstimateControl, FieldControl, PointsControl, PriorityControl, StatusControl, TagsControl } from './controls';
import { AssigneeMenu, ListPicker } from './pickers';
import { Attachments, Checklists, Relationships, Subtasks, TaskSearchMenu, TimeInStatus, TimeTracker, uploadFiles } from './TaskSections';
import { ActivityPanel } from './ActivityPanel';
import { TypeIcon, TypeMenu } from '../library/TaskTypes';
import { RecurrenceControl } from '../library/Recurrence';
import { saveAsTemplate } from '../library/Templates';
import { PublicLinkPanel } from '../library/DocExtras';
import { CreateFieldModal } from './CreateFieldModal';

function Prop({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2">
      <div className="flex w-[124px] shrink-0 items-center gap-2 text-[13px] text-fg-muted">
        <span className="text-fg-faint">{icon}</span>
        {label}
      </div>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </div>
  );
}

function usePresence(taskId: string) {
  const wd = useWorkspace();
  const me = useMe();
  const [viewers, setViewers] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (!wd) return;
    const s = getSocket();
    s?.emit('presence:task', { workspaceId: wd.ws.id, taskId });
    const off = onSocket('presence:task', (p: { userId: string; taskId: string | null }) => {
      if (p.userId === me.id) return;
      setViewers((v) => ({ ...v, [p.userId]: p.taskId }));
      // Answer so newcomers learn we're here too.
      if (p.taskId === taskId) s?.emit('presence:task', { workspaceId: wd.ws.id, taskId });
    });
    return () => {
      off();
      s?.emit('presence:task', { workspaceId: wd.ws.id, taskId: null });
    };
  }, [taskId, wd?.ws.id, me.id]);
  return Object.entries(viewers)
    .filter(([, t]) => t === taskId)
    .map(([u]) => wd?.memberMap.get(u))
    .filter(Boolean) as NonNullable<ReturnType<NonNullable<typeof wd>['memberMap']['get']>>[];
}

export function TaskDetailView({ taskId, mode, onClose }: { taskId: string; mode: 'modal' | 'page'; onClose?: () => void }) {
  const { data: task, isLoading, error } = useTaskDetail(taskId);
  const pushRecent = useUI((s) => s.pushRecent);
  const navigateTo = useNavigate();
  // Custom IDs (e.g. /t/AHN-12) resolve to the real id so caches & realtime line up.
  useEffect(() => {
    if (!task || task.id === taskId) return;
    if (mode === 'page') navigateTo(`/t/${task.id}`, { replace: true });
    else useUI.getState().openTask(task.id);
  }, [task?.id, taskId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (task) pushRecent({ type: 'task', id: task.id, name: task.name, color: task.status.color });
  }, [task?.id, task?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <PageLoader />;
  if (error || !task)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-[15px] font-semibold">Task not found</p>
        <p className="text-[13px] text-fg-muted">It may have been deleted or you don't have access.</p>
        {onClose && (
          <button className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    );
  return <TaskDetailBody task={task} mode={mode} onClose={onClose} />;
}

function TaskDetailBody({ task, mode, onClose }: { task: TTaskDetail; mode: 'modal' | 'page'; onClose?: () => void }) {
  const wd = useWorkspace();
  const navigate = useNavigate();
  const openTask = useUI((s) => s.openTask);
  const viewers = usePresence(task.id);
  const [name, setName] = useState(task.name);
  const [dragging, setDragging] = useState(false);
  const [fieldModal, setFieldModal] = useState(false);
  // Custom Fields start collapsed (ClickUp-style); the choice is remembered per browser.
  const [fieldsOpen, setFieldsOpen] = useState(() => localStorage.getItem('renwu-fields-open') === '1');
  const toggleFields = () =>
    setFieldsOpen((v) => {
      localStorage.setItem('renwu-fields-open', v ? '0' : '1');
      return !v;
    });
  const descTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastDesc = useRef(task.description);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setName(task.name), [task.name]);
  useEffect(() => {
    const el = titleRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [name]);

  const fields = wd?.fieldsForList(task.listId) ?? [];
  const type = task.typeId ? wd?.typeMap.get(task.typeId) : undefined;
  const isFav = wd?.favorites.some((f) => f.type === 'task' && f.entityId === task.id);
  const cid = customId(wd?.ws.prefix, task.seq);
  const done = isDone(task.status.type);

  const saveName = () => {
    const n = name.trim();
    if (!n) return setName(task.name);
    if (n !== task.name) taskActions.update(task, { name: n });
  };
  const saveDescription = (html: string) => {
    clearTimeout(descTimer.current);
    if (html === lastDesc.current) return;
    lastDesc.current = html;
    taskActions.update(task, { description: html });
  };
  const queueDescription = (html: string) => {
    clearTimeout(descTimer.current);
    descTimer.current = setTimeout(() => saveDescription(html), 900);
  };
  useEffect(() => () => clearTimeout(descTimer.current), []);

  const toggleFav = async () => {
    const fav = wd?.favorites.find((f) => f.type === 'task' && f.entityId === task.id);
    await (fav ? api.del(`/favorites/${fav.id}`) : api.post('/favorites', { workspaceId: wd!.ws.id, type: 'task', entityId: task.id }));
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    toast.success(fav ? 'Removed from Favorites' : 'Added to Favorites');
  };

  const setWatchers = (ids: string[]) =>
    api
      .put(`/tasks/${task.id}/watchers`, { userIds: ids })
      .then(() => queryClient.invalidateQueries({ queryKey: ['task', task.id] }))
      .catch((e) => toast.error(errorMessage(e)));

  const loc = task.location;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {loc && (
          <div className="flex min-w-0 items-center gap-1 text-[13px] text-fg-muted">
            <Link to={`/s/${loc.space.id}`} onClick={onClose} className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-hover hover:text-fg">
              <SpaceIcon name={loc.space.name} color={loc.space.color} size={16} />
              <span className="truncate">{loc.space.name}</span>
            </Link>
            {loc.folder && (
              <>
                <ChevronRight size={13} className="text-fg-faint" />
                <Link to={`/f/${loc.folder.id}`} onClick={onClose} className="truncate rounded px-1 py-0.5 hover:bg-hover hover:text-fg">
                  {loc.folder.name}
                </Link>
              </>
            )}
            <ChevronRight size={13} className="text-fg-faint" />
            <Link to={`/l/${loc.list.id}`} onClick={onClose} className="truncate rounded px-1 py-0.5 hover:bg-hover hover:text-fg">
              {loc.list.name}
            </Link>
            {task.parent && (
              <>
                <ChevronRight size={13} className="text-fg-faint" />
                <button onClick={() => openTask(task.parent!.id)} className="max-w-[180px] truncate rounded px-1 py-0.5 hover:bg-hover hover:text-fg">
                  {task.parent.name}
                </button>
              </>
            )}
          </div>
        )}
        <div className="flex-1" />
        {viewers.length > 0 && (
          <Tooltip content={`${viewers.map((v) => v.name).join(', ')} viewing`}>
            <span className="flex items-center gap-1.5 rounded-full bg-[#00B884]/10 py-0.5 pr-2 pl-0.5 text-[11px] font-medium text-[#00B884]">
              <AvatarGroup users={viewers} size="xs" max={3} /> viewing
            </span>
          </Tooltip>
        )}
        <Tooltip content="Copy task ID">
          <button
            className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2 font-mono text-xs whitespace-nowrap text-fg-muted hover:bg-hover"
            onClick={() => (copyToClipboard(cid), toast.success(`Copied ${cid}`))}
          >
            <Hash size={12} />
            {cid}
          </button>
        </Tooltip>
        <Popover
          placement="bottom-end"
          render={() => <AssigneeMenu title="Watchers" members={wd?.members ?? []} value={task.watchers.map((w) => w.id)} onChange={setWatchers} />}
        >
          <button className="btn btn-ghost btn-sm gap-1">
            <Eye size={15} /> {task.watchers.length}
          </button>
        </Popover>
        <Tooltip content={isFav ? 'Remove from Favorites' : 'Add to Favorites'}>
          <button className="icon-btn" onClick={toggleFav}>
            <Star size={16} className={cn(isFav && 'fill-[#F8AE00] text-[#F8AE00]')} />
          </button>
        </Tooltip>
        <Popover
          placement="bottom-end"
          render={({ close }) => (
            <div className="menu w-[220px]">
              <MenuItem icon={<Link2 size={15} />} onClick={() => (close(), copyToClipboard(`${location.origin}/t/${task.id}`), toast.success('Link copied'))}>
                Copy link
              </MenuItem>
              <MenuItem icon={<Hash size={15} />} onClick={() => (close(), copyToClipboard(cid), toast.success('ID copied'))}>
                Copy ID
              </MenuItem>
              <Popover placement="left-start" render={() => <PublicLinkPanel kind="tasks" id={task.id} token={task.publicToken} />}>
                <button className="menu-item">
                  <Globe size={15} className={task.publicToken ? 'text-[#00B884]' : 'text-fg-muted'} /> <span className="flex-1">Share publicly</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              <MenuItem icon={<Copy size={15} />} onClick={async () => {
                close();
                const t = await taskActions.duplicate(task);
                if (t) openTask(t.id);
              }}>
                Duplicate
              </MenuItem>
              <MenuItem icon={<LayoutTemplate size={15} />} onClick={() => (close(), saveAsTemplate('task', task.id, task.name))}>
                Save as template
              </MenuItem>
              <Popover
                placement="left-start"
                render={({ close: c2 }) => (
                  <TaskSearchMenu
                    excludeId={task.id}
                    onPick={async (t) => {
                      c2();
                      close();
                      if (!(await confirmDialog({ title: `Merge into “${t.name}”?`, message: `Comments, files, time, checklists, subtasks, assignees and tags of “${task.name}” move to “${t.name}”, then this task is removed.`, confirmText: 'Merge' }))) return;
                      try {
                        await api.post('/tasks/merge', { targetId: t.id, sourceIds: [task.id] });
                        queryClient.invalidateQueries({ queryKey: ['tasks'] });
                        toast.success('Tasks merged');
                        openTask(t.id);
                      } catch (e) {
                        toast.error(errorMessage(e));
                      }
                    }}
                  />
                )}
              >
                <button className="menu-item">
                  <Merge size={15} className="text-fg-muted" /> <span className="flex-1">Merge into…</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              <Popover placement="left-start" render={({ close: c2 }) => <ListPicker title="Move to" value={task.listId} onChange={(id) => (c2(), close(), taskActions.update(task, { listId: id }))} />}>
                <button className="menu-item">
                  <MoveRight size={15} className="text-fg-muted" /> <span className="flex-1">Move</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              <Popover
                placement="left-start"
                render={({ close: c2 }) => (
                  <TaskSearchMenu
                    excludeId={task.id}
                    onPick={(t) => (c2(), close(), taskActions.update(task, { parentId: t.id }).then(() => toast.success(`Now a subtask of "${t.name}"`)))}
                  />
                )}
              >
                <button className="menu-item">
                  <GitBranch size={15} className="text-fg-muted" /> <span className="flex-1">Make subtask of…</span> <ChevronRight size={13} className="text-fg-faint" />
                </button>
              </Popover>
              {task.parentId && (
                <MenuItem icon={<ArrowUpRight size={15} />} onClick={() => (close(), taskActions.update(task, { parentId: null }), toast.success('Converted to a task'))}>
                  Convert to task
                </MenuItem>
              )}
              <MenuItem icon={<Archive size={15} />} onClick={() => (close(), taskActions.update(task, { archived: !task.archived }), toast.success(task.archived ? 'Task restored' : 'Task archived'))}>
                {task.archived ? 'Unarchive' : 'Archive'}
              </MenuItem>
              <div className="menu-sep" />
              <MenuItem
                danger
                icon={<Trash2 size={15} />}
                onClick={async () => {
                  close();
                  if (await confirmDialog({ title: 'Delete this task?', message: `"${task.name}" and its subtasks move to the Trash. You can restore them for 30 days.`, confirmText: 'Delete', danger: true })) {
                    await taskActions.remove(task);
                    toast.success('Task deleted');
                    if (mode === 'page') navigate(-1);
                    else onClose?.();
                  }
                }}
              >
                Delete
              </MenuItem>
            </div>
          )}
        >
          <button className="icon-btn">
            <MoreHorizontal size={16} />
          </button>
        </Popover>
        {mode === 'modal' ? (
          <Tooltip content="Open full page">
            <button className="icon-btn" onClick={() => (onClose?.(), navigate(`/t/${task.id}`))}>
              <Maximize2 size={15} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content="Back">
            <button className="icon-btn" onClick={() => navigate(-1)}>
              <Minimize2 size={15} />
            </button>
          </Tooltip>
        )}
        {onClose && (
          <button className="icon-btn" onClick={onClose}>
            <X size={17} />
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Main column */}
        <div
          className={cn('relative min-w-0 flex-1 overflow-y-auto', dragging && 'ring-2 ring-primary ring-inset')}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragging(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragging(false);
            uploadFiles(task.id, e.dataTransfer.files);
          }}
        >
          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-primary/5 text-[15px] font-semibold text-primary">
              Drop files to attach
            </div>
          )}
          <div className="mx-auto max-w-[860px] px-4 py-5 md:px-8 md:py-6">
            <div className="mb-2 flex items-center gap-2 text-xs text-fg-muted">
              <Popover render={({ close }) => <TypeMenu value={task.typeId} onChange={(typeId) => (close(), taskActions.update(task, { typeId }))} />}>
                <button className="flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 hover:bg-hover" title="Change task type">
                  {type ? <TypeIcon type={type} size={12} /> : <CircleDot size={12} />} {type?.name ?? (task.parentId ? 'Subtask' : 'Task')}
                </button>
              </Popover>
              {task.archived && <span className="rounded-md bg-[#F8AE00]/15 px-1.5 py-0.5 font-medium text-[#B07A00]">Archived</span>}
              {task.parent && (
                <button onClick={() => openTask(task.parent!.id)} className="flex items-center gap-1 hover:text-primary">
                  <ArrowUpRight size={12} /> Subtask of <b className="font-medium">{task.parent.name}</b>
                </button>
              )}
            </div>
            <textarea
              ref={titleRef}
              rows={1}
              value={name}
              onChange={(e) => setName(e.target.value.replace(/\n/g, ''))}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLTextAreaElement).blur();
                }
                if (e.key === 'Escape') {
                  setName(task.name);
                  (e.target as HTMLTextAreaElement).blur();
                }
              }}
              className="w-full resize-none overflow-hidden bg-transparent text-[26px] leading-tight font-bold outline-none"
            />

            <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-0.5 md:grid-cols-2">
              <Prop icon={<CircleDot size={15} />} label="Status">
                <div className="flex items-center gap-1">
                  <StatusControl task={task} />
                  <Tooltip content={done ? 'Reopen' : 'Mark complete'}>
                    <button
                      onClick={() => taskActions.toggleComplete(task)}
                      className={cn(
                        'flex h-6 w-6 items-center justify-center rounded-md border',
                        done ? 'border-[#00B884] bg-[#00B884] text-white' : 'border-line text-fg-faint hover:border-[#00B884] hover:text-[#00B884]',
                      )}
                    >
                      <Check size={14} strokeWidth={3} />
                    </button>
                  </Tooltip>
                </div>
              </Prop>
              <Prop icon={<Users size={15} />} label="Assignees">
                <AssigneeControl task={task} size="md" max={5} />
              </Prop>
              <Prop icon={<Calendar size={15} />} label="Dates">
                <div className="flex items-center gap-1 text-[13px]">
                  <DateControl task={task} field="startDate" />
                  <span className="text-fg-faint">→</span>
                  <DateControl task={task} field="dueDate" />
                </div>
              </Prop>
              <Prop icon={<Flag size={15} />} label="Priority">
                <PriorityControl task={task} showLabel />
              </Prop>
              <Prop icon={<Hourglass size={15} />} label="Time estimate">
                <EstimateControl task={task} />
              </Prop>
              <Prop icon={<Timer size={15} />} label="Track time">
                <TimeTracker task={task} />
              </Prop>
              <Prop icon={<TagIcon size={15} />} label="Tags">
                <TagsControl task={task} wrap />
              </Prop>
              <Prop icon={<Network size={15} />} label="Relationships">
                <Relationships task={task} />
              </Prop>
              <Prop icon={<Hash size={15} />} label="Sprint points">
                <PointsControl task={task} />
              </Prop>
              <Prop icon={<Repeat size={15} />} label="Repeat">
                <RecurrenceControl task={task} />
              </Prop>
              <Prop icon={<Avatar user={task.creator} size="xs" tooltip={false} />} label="Created by">
                <span className="text-[13px] text-fg-muted">{task.creator?.name}</span>
              </Prop>
            </div>

            {/* Custom fields */}
            <div className="mt-5">
              <div className="mb-1 flex items-center gap-2">
                <button onClick={toggleFields} className="flex items-center gap-1 rounded px-1 py-0.5 text-[13px] font-semibold text-fg-muted hover:bg-hover hover:text-fg">
                  <ChevronRight size={14} className={cn('transition-transform', fieldsOpen && 'rotate-90')} />
                  Custom Fields
                  {fields.length > 0 && (
                    <span className="ml-1 text-xs font-normal text-fg-faint">
                      {fields.filter((f) => !isEmptyValue(task.fields[f.id])).length}/{fields.length} filled
                    </span>
                  )}
                </button>
                <div className="flex-1" />
                <button className="btn btn-ghost btn-sm" onClick={() => setFieldModal(true)}>
                  <Settings2 size={13} /> Add field
                </button>
              </div>
              {fieldsOpen &&
                (fields.length ? (
                  <div className="overflow-hidden rounded-lg border border-line">
                    {fields.map((f) => (
                      <div key={f.id} className="flex min-h-9 items-center border-b border-line last:border-b-0">
                        <div className="w-[180px] shrink-0 self-stretch border-r border-line bg-subtle px-3 py-2 text-[13px] text-fg-muted">{f.name}</div>
                        <div className="min-w-0 flex-1 px-2">
                          <FieldControl task={task} field={f} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-fg-faint">No custom fields in this location yet.</p>
                ))}
            </div>

            {/* Description */}
            <div className="mt-6">
              <h3 className="mb-2 text-[13px] font-semibold text-fg-muted">Description</h3>
              <div className="min-h-[90px] rounded-lg border border-transparent px-1 py-1 transition-colors hover:border-line focus-within:border-line">
                <RichEditor
                  value={task.description}
                  onChange={queueDescription}
                  onBlur={saveDescription}
                  placeholder="Add a description, or type '/' for commands"
                />
              </div>
            </div>

            <div className="mt-8 space-y-8 pb-10">
              <Subtasks task={task} />
              <Checklists task={task} />
              <Attachments task={task} />
              <TimeInStatus task={task} />
            </div>
          </div>
        </div>

        {/* Activity */}
        <div className="hidden w-[400px] shrink-0 border-l border-line lg:block">
          <ActivityPanel task={task} />
        </div>
      </div>
      {fieldModal && <CreateFieldModal listId={task.listId} onClose={() => setFieldModal(false)} />}
    </div>
  );
}

export function AddPropButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1 rounded px-1 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
      <Plus size={13} /> {children}
    </button>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  ArrowRightLeft,
  Ban,
  CheckSquare,
  ChevronDown,
  Download,
  File as FileIcon,
  Link2,
  MoreHorizontal,
  Paperclip,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  CornerDownRight,
  GitBranch,
  ChevronRight,
} from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { taskActions, useMe, useWorkspace } from '../../lib/hooks';
import type { Checklist, Relation, SearchResults, TaskDetail, TimeEntry } from '../../lib/types';
import { cn, customId, formatBytes, formatDuration, humanSpan, isDone, parseDuration, timeAgo } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { MenuItem, Popover, Tooltip } from '../ui/Popover';
import { Checkbox, ProgressBar, StatusDot } from '../ui/misc';
import { confirmDialog, promptDialog } from '../ui/Modal';
import { AssigneeControl, DateControl, PriorityControl, StatusControl } from './controls';
import { AssigneeMenu } from './pickers';
import { useRunningTimer } from '../layout/Topbar';

const refreshTask = (id: string) => {
  queryClient.invalidateQueries({ queryKey: ['task', id] });
  queryClient.invalidateQueries({ queryKey: ['tasks'] });
};

async function call(fn: () => Promise<unknown>, taskId: string) {
  try {
    await fn();
    refreshTask(taskId);
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export function SectionTitle({ title, right, count }: { title: string; right?: React.ReactNode; count?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {count !== undefined && <span className="text-xs text-fg-muted">{count}</span>}
      <div className="flex-1" />
      {right}
    </div>
  );
}

/* ----------------------------- Subtasks ----------------------------- */

export function Subtasks({ task }: { task: TaskDetail }) {
  const openTask = useUI((s) => s.openTask);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const done = task.subtasks.filter((s) => isDone(s.status.type)).length;
  const add = async () => {
    if (!name.trim()) return setAdding(false);
    const created = await taskActions.create({ parentId: task.id, name: name.trim() });
    if (created) setName('');
  };
  return (
    <section>
      <SectionTitle
        title="Subtasks"
        count={task.subtasks.length ? `${done}/${task.subtasks.length}` : undefined}
        right={
          <button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add subtask
          </button>
        }
      />
      {task.subtasks.length > 0 && <ProgressBar value={done / task.subtasks.length} color="#00B884" className="mb-2" />}
      <div className="overflow-hidden rounded-lg border border-line">
        {task.subtasks.map((s) => (
          <div key={s.id} onClick={() => openTask(s.id)} className="group flex h-9 cursor-pointer items-center gap-2 border-b border-line px-2 last:border-b-0 hover:bg-hover">
            <StatusControl task={s} variant="dot" />
            <span className={cn('flex-1 truncate text-[13px]', isDone(s.status.type) && 'text-fg-muted line-through')}>{s.name}</span>
            {s.subtaskCount > 0 && (
              <span className="flex items-center gap-0.5 text-[11px] text-fg-faint" title="Subtasks">
                <GitBranch size={12} /> {s.subtaskDone}/{s.subtaskCount}
              </span>
            )}
            <span className="text-[11px] font-semibold tracking-wide text-fg-faint uppercase opacity-0 group-hover:opacity-100">{s.status.name}</span>
            <AssigneeControl task={s} size="xs" max={2} />
            <DateControl task={s} compact />
            <PriorityControl task={s} />
          </div>
        ))}
        {adding ? (
          <div className="flex h-9 items-center gap-2 px-2">
            <CornerDownRight size={14} className="text-fg-faint" />
            <input
              autoFocus
              className="h-7 flex-1 bg-transparent text-[13px] outline-none"
              placeholder="Subtask name — press Enter to add"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
                if (e.key === 'Escape') setAdding(false);
              }}
              onBlur={() => !name && setAdding(false)}
            />
            <button className="btn btn-primary btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={add}>
              Save
            </button>
          </div>
        ) : (
          !task.subtasks.length && (
            <button onClick={() => setAdding(true)} className="flex h-9 w-full items-center gap-2 px-3 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
              <Plus size={14} /> Add subtask
            </button>
          )
        )}
      </div>
    </section>
  );
}

/* ----------------------------- Checklists ----------------------------- */

function ChecklistBlock({ checklist, taskId }: { checklist: Checklist; taskId: string }) {
  const wd = useWorkspace();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const done = checklist.items.filter((i) => i.resolved).length;
  const addItem = async () => {
    if (!name.trim()) return;
    await call(() => api.post(`/checklists/${checklist.id}/items`, { name: name.trim() }), taskId);
    setName('');
  };
  const toggle = (id: string, resolved: boolean) => {
    queryClient.setQueryData<TaskDetail>(['task', taskId], (old) =>
      old
        ? {
            ...old,
            checklists: old.checklists.map((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, resolved } : i)) })),
          }
        : old,
    );
    call(() => api.patch(`/checklist-items/${id}`, { resolved }), taskId);
  };
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div className="flex items-center gap-2 bg-subtle px-3 py-2">
        <button onClick={() => setOpen(!open)} className="text-fg-faint">
          <ChevronDown size={14} className={cn('transition-transform', !open && '-rotate-90')} />
        </button>
        <span className="text-[13px] font-semibold">{checklist.name}</span>
        <span className="text-xs text-fg-muted">
          {done}/{checklist.items.length}
        </span>
        <ProgressBar value={checklist.items.length ? done / checklist.items.length : 0} color="#00B884" className="ml-1 w-20" />
        <div className="flex-1" />
        <Popover
          placement="bottom-end"
          render={({ close }) => (
            <div className="menu w-[180px]">
              <MenuItem
                onClick={async () => {
                  close();
                  const n = await promptDialog({ title: 'Rename checklist', defaultValue: checklist.name });
                  if (n) call(() => api.patch(`/checklists/${checklist.id}`, { name: n }), taskId);
                }}
              >
                Rename
              </MenuItem>
              <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), call(() => api.del(`/checklists/${checklist.id}`), taskId))}>
                Delete checklist
              </MenuItem>
            </div>
          )}
        >
          <button className="icon-btn h-6 w-6">
            <MoreHorizontal size={14} />
          </button>
        </Popover>
      </div>
      {open && (
        <div>
          {checklist.items.map((item) => (
            <div key={item.id} className="group flex h-9 items-center gap-2.5 border-t border-line px-3 hover:bg-hover">
              <Checkbox checked={item.resolved} onChange={(v) => toggle(item.id, v)} round />
              {editing === item.id ? (
                <input
                  autoFocus
                  defaultValue={item.name}
                  className="h-7 flex-1 bg-transparent text-[13px] outline-none"
                  onBlur={(e) => {
                    setEditing(null);
                    if (e.target.value.trim() && e.target.value !== item.name) call(() => api.patch(`/checklist-items/${item.id}`, { name: e.target.value.trim() }), taskId);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              ) : (
                <span onClick={() => setEditing(item.id)} className={cn('flex-1 cursor-text truncate text-[13px]', item.resolved && 'text-fg-faint line-through')}>
                  {item.name}
                </span>
              )}
              <Popover
                render={({ close }) => (
                  <AssigneeMenu
                    single
                    title="Assign item"
                    members={wd?.members ?? []}
                    value={item.assigneeId ? [item.assigneeId] : []}
                    onChange={(ids) => (close(), call(() => api.patch(`/checklist-items/${item.id}`, { assigneeId: ids[0] ?? null }), taskId))}
                  />
                )}
              >
                <button className={cn(!item.assignee && 'opacity-0 group-hover:opacity-100')}>
                  {item.assignee ? <Avatar user={item.assignee} size="xs" /> : <span className="icon-btn h-6 w-6"><Plus size={12} /></span>}
                </button>
              </Popover>
              <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => call(() => api.del(`/checklist-items/${item.id}`), taskId)}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          {adding ? (
            <div className="flex h-9 items-center gap-2 border-t border-line px-3">
              <Plus size={14} className="text-fg-faint" />
              <input
                autoFocus
                className="h-7 flex-1 bg-transparent text-[13px] outline-none"
                placeholder="New item — Enter to add, Esc to finish"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addItem();
                  if (e.key === 'Escape') setAdding(false);
                }}
                onBlur={() => !name && setAdding(false)}
              />
            </div>
          ) : (
            <button onClick={() => setAdding(true)} className="flex h-9 w-full items-center gap-2 border-t border-line px-3 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
              <Plus size={14} /> New checklist item
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Checklists({ task }: { task: TaskDetail }) {
  const add = async () => {
    const name = await promptDialog({ title: 'New checklist', defaultValue: 'Checklist', confirmText: 'Create' });
    if (name) call(() => api.post(`/tasks/${task.id}/checklists`, { name }), task.id);
  };
  return (
    <section>
      <SectionTitle
        title="Checklists"
        count={task.checklistTotal ? `${task.checklistDone}/${task.checklistTotal}` : undefined}
        right={
          <button className="btn btn-ghost btn-sm" onClick={add}>
            <Plus size={14} /> Add checklist
          </button>
        }
      />
      <div className="space-y-3">
        {task.checklists.map((c) => (
          <ChecklistBlock key={c.id} checklist={c} taskId={task.id} />
        ))}
        {!task.checklists.length && (
          <button onClick={add} className="flex h-9 w-full items-center gap-2 rounded-lg border border-dashed border-line px-3 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
            <CheckSquare size={14} /> Break work down into a checklist
          </button>
        )}
      </div>
    </section>
  );
}

/* ----------------------------- Attachments ----------------------------- */

export async function uploadFiles(taskId: string, files: FileList | File[]) {
  const list = Array.from(files);
  if (!list.length) return;
  const id = toast.loading(`Uploading ${list.length} file${list.length > 1 ? 's' : ''}…`);
  try {
    for (const f of list) await api.upload(`/tasks/${taskId}/attachments`, f);
    toast.success('Uploaded', { id });
    refreshTask(taskId);
  } catch (e) {
    toast.error(errorMessage(e), { id });
  }
}

export function Attachments({ task }: { task: TaskDetail }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section>
      <SectionTitle
        title="Attachments"
        count={task.attachments.length || undefined}
        right={
          <button className="btn btn-ghost btn-sm" onClick={() => input.current?.click()}>
            <Upload size={14} /> Upload
          </button>
        }
      />
      <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && uploadFiles(task.id, e.target.files).then(() => (e.target.value = ''))} />
      {task.attachments.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {task.attachments.map((a) => {
            const isImage = a.mimeType.startsWith('image/');
            return (
              <div key={a.id} className="group relative overflow-hidden rounded-lg border border-line bg-surface">
                <a href={a.url} target="_blank" rel="noreferrer" className="block">
                  <div className="flex h-24 items-center justify-center bg-subtle">
                    {isImage ? <img src={a.url} alt={a.name} className="h-full w-full object-cover" /> : <FileIcon size={28} className="text-fg-faint" />}
                  </div>
                  <div className="p-2">
                    <div className="truncate text-xs font-medium">{a.name}</div>
                    <div className="text-[11px] text-fg-faint">
                      {formatBytes(a.size)} · {timeAgo(a.createdAt)}
                    </div>
                  </div>
                </a>
                <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <a href={a.url} download={a.name} className="flex h-6 w-6 items-center justify-center rounded bg-black/55 text-white hover:bg-black/70">
                    <Download size={12} />
                  </a>
                  <button
                    onClick={async () => {
                      if (await confirmDialog({ title: 'Delete attachment?', message: a.name, confirmText: 'Delete', danger: true }))
                        call(() => api.del(`/attachments/${a.id}`), task.id);
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded bg-black/55 text-white hover:bg-[#E44C4C]"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <button
          onClick={() => input.current?.click()}
          className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-line py-5 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted"
        >
          <Paperclip size={16} />
          Drop files here or <span className="text-primary">browse</span>
        </button>
      )}
    </section>
  );
}

/* ----------------------------- Relationships ----------------------------- */

const REL_LABEL = { waiting_on: 'Waiting on', blocking: 'Blocking', linked: 'Linked' } as const;

export function TaskSearchMenu({ onPick, excludeId }: { onPick: (t: SearchResults['tasks'][number]) => void; excludeId?: string }) {
  const wd = useWorkspace();
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['search', wd?.ws.id, q, 'tasks'],
    queryFn: () => api.get<SearchResults>(`/search?workspaceId=${wd!.ws.id}&q=${encodeURIComponent(q || ' ')}`),
    enabled: !!wd && q.trim().length > 0,
  });
  return (
    <div className="menu w-[320px]">
      <div className="relative mb-1">
        <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-faint" />
        <input autoFocus className="input pl-7" placeholder="Search tasks by name or ID…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {(data?.tasks ?? [])
        .filter((t) => t.id !== excludeId)
        .map((t) => (
          <button key={t.id} className="menu-item" onClick={() => onPick(t)}>
            <StatusDot color={t.status.color} done={isDone(t.status.type)} />
            <span className="flex-1 truncate">{t.name}</span>
            <span className="font-mono text-[11px] text-fg-faint">{customId(wd?.ws.prefix, t.seq)}</span>
          </button>
        ))}
      {!q && <div className="px-2 py-3 text-center text-xs text-fg-faint">Type to search tasks</div>}
    </div>
  );
}

export function Relationships({ task }: { task: TaskDetail }) {
  const openTask = useUI((s) => s.openTask);
  const [kind, setKind] = useState<Relation['kind']>('waiting_on');
  const groups = (['waiting_on', 'blocking', 'linked'] as const).map((k) => ({ k, items: task.relations.filter((r) => r.kind === k) })).filter((g) => g.items.length);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {groups.map((g) => (
        <div key={g.k} className="flex flex-wrap items-center gap-1">
          <span className={cn('flex items-center gap-1 text-xs font-medium', g.k === 'waiting_on' ? 'text-[#E16B16]' : g.k === 'blocking' ? 'text-[#E44C4C]' : 'text-fg-muted')}>
            {g.k === 'blocking' ? <Ban size={12} /> : g.k === 'waiting_on' ? <ArrowRightLeft size={12} /> : <Link2 size={12} />}
            {REL_LABEL[g.k]}
          </span>
          {g.items.map((r) => (
            <span key={r.id} className="group inline-flex h-6 max-w-[220px] items-center gap-1 rounded-md border border-line bg-surface pr-1 pl-1.5 text-xs">
              <StatusDot color={r.task.status.color} done={isDone(r.task.status.type)} size={10} />
              <button className="truncate hover:underline" onClick={() => openTask(r.task.id)}>
                {r.task.name}
              </button>
              <button className="text-fg-faint opacity-0 group-hover:opacity-100 hover:text-[#E44C4C]" onClick={() => call(() => api.del(`/relations/${r.id}`), task.id)}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ))}
      <Popover
        render={({ close }) => (
          <div className="flex flex-col">
            <div className="menu mb-1 flex w-[320px] gap-1 p-1">
              {(['waiting_on', 'blocking', 'linked'] as const).map((k) => (
                <button key={k} onClick={() => setKind(k)} className={cn('flex-1 rounded-md py-1 text-xs', kind === k ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
                  {REL_LABEL[k]}
                </button>
              ))}
            </div>
            <TaskSearchMenu
              excludeId={task.id}
              onPick={(t) => {
                close();
                call(() => api.post(`/tasks/${task.id}/relations`, { otherId: t.id, kind }), task.id);
              }}
            />
          </div>
        )}
      >
        <button className="flex h-6 items-center gap-1 rounded px-1 text-xs text-fg-faint hover:bg-hover hover:text-fg-muted">
          <Plus size={13} /> {task.relations.length ? '' : 'Add'}
        </button>
      </Popover>
    </div>
  );
}

/* ----------------------------- Time tracking ----------------------------- */

export function TimeTracker({ task }: { task: TaskDetail }) {
  const me = useMe();
  const { data: running } = useRunningTimer();
  const isRunning = running?.taskId === task.id;
  const [, tick] = useState(0);
  const [manual, setManual] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [day, setDay] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [startAt, setStartAt] = useState('');
  useEffect(() => {
    if (!isRunning) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [isRunning]);
  const completed = task.timeEntries.filter((e) => e.endedAt).reduce((s, e) => s + e.duration, 0);
  const live = isRunning && running ? (Date.now() - new Date(running.startedAt).getTime()) / 1000 : 0;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['time'] });
    refreshTask(task.id);
  };
  const toggle = async () => {
    try {
      if (isRunning) await api.post('/time/stop');
      else await api.post(`/tasks/${task.id}/time/start`);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const addManual = async () => {
    const minutes = parseDuration(manual);
    if (!minutes) return toast.error('Enter a duration like 1h 30m');
    if (!day) return toast.error('Choose the day');
    // Start time: the one entered; otherwise today ends "now", other days start at 9:00.
    const [y, m, d] = day.split('-').map(Number);
    const start = new Date(y, m - 1, d, 9, 0, 0, 0);
    if (startAt) {
      const [h, mi] = startAt.split(':').map(Number);
      start.setHours(h || 0, mi || 0, 0, 0);
    } else if (day === format(new Date(), 'yyyy-MM-dd')) {
      start.setTime(Date.now() - minutes * 60_000);
    }
    if (start.getTime() > Date.now()) return toast.error('Time can’t be logged in the future');
    try {
      await api.post(`/tasks/${task.id}/time`, { duration: minutes * 60, startedAt: start.toISOString(), description: note, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) });
      setManual('');
      setNote('');
      setTags('');
      setStartAt('');
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex items-center gap-1.5">
      <Tooltip content={isRunning ? 'Stop timer' : 'Start timer'}>
        <button
          onClick={toggle}
          className={cn('flex h-6 w-6 items-center justify-center rounded-full text-white', isRunning ? 'bg-[#E44C4C]' : 'bg-[#00B884] hover:brightness-110')}
        >
          {isRunning ? <Pause size={11} fill="#fff" /> : <Play size={11} fill="#fff" className="ml-px" />}
        </button>
      </Tooltip>
      <Popover
        render={() => (
          <div className="menu w-[340px] p-0">
            <div className="border-b border-line p-3">
              <div className="mb-2 text-xs font-semibold text-fg-muted">Add time manually</div>
              <div className="flex gap-2">
                <input className="input" placeholder="e.g. 1h 30m" value={manual} onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addManual()} />
                <button className="btn btn-primary" onClick={addManual}>
                  Add
                </button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <label className="flex-1">
                  <span className="mb-0.5 block text-[11px] text-fg-faint">Date</span>
                  <input type="date" className="input h-8 text-xs" value={day} max={format(new Date(), 'yyyy-MM-dd')} onChange={(e) => setDay(e.target.value)} />
                </label>
                <label className="w-[110px]">
                  <span className="mb-0.5 block text-[11px] text-fg-faint">Start (optional)</span>
                  <input type="time" className="input h-8 text-xs" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
                </label>
              </div>
              <input className="input mt-2" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <input className="input mt-2" placeholder="Tags, comma separated (optional)" value={tags} onChange={(e) => setTags(e.target.value)} />
            </div>
            <div className="max-h-[260px] overflow-y-auto p-1">
              <div className="menu-label">Time entries</div>
              {task.timeEntries.map((e: TimeEntry) => (
                <div key={e.id} className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
                  <Avatar user={e.user} size="xs" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{e.endedAt ? formatDuration(e.duration) : 'Running…'}</div>
                    <div className="truncate text-[11px] text-fg-faint">
                      {format(new Date(e.startedAt), 'MMM d, h:mm a')}
                      {e.description && ` · ${e.description}`}
                    </div>
                    {(() => {
                      try {
                        const tg: string[] = JSON.parse(e.tags ?? '[]');
                        return tg.length ? (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {tg.map((t) => (
                              <span key={t} className="rounded bg-hover px-1 text-[10px] text-fg-muted">
                                #{t}
                              </span>
                            ))}
                          </div>
                        ) : null;
                      } catch {
                        return null;
                      }
                    })()}
                  </div>
                  {e.userId === me.id && (
                    <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => api.del(`/time/${e.id}`).then(refresh)}>
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
              {!task.timeEntries.length && <div className="px-2 py-3 text-center text-xs text-fg-faint">No time tracked yet</div>}
            </div>
          </div>
        )}
      >
        <button className={cn('rounded px-1 text-[13px] hover:bg-hover', isRunning ? 'font-mono text-[#00B884] tabular-nums' : 'text-fg-muted')}>
          {isRunning ? formatDuration(completed + live, { seconds: true }) : completed ? formatDuration(completed) : 'Start'}
        </button>
      </Popover>
    </div>
  );
}

/* ----------------------------- Time in status ----------------------------- */

interface StatusTotal {
  name: string;
  color: string;
  type: string;
  seconds: number;
  current: boolean;
  visits: number;
}

/** How long this task spent in each status (from its status history). */
export function TimeInStatus({ task }: { task: TaskDetail }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['time-in-status', task.id, task.status.id, task.updatedAt],
    queryFn: () => api.get<{ totals: StatusTotal[] }>(`/tasks/${task.id}/time-in-status`),
    enabled: open,
  });
  const total = (data?.totals ?? []).reduce((n, t) => n + t.seconds, 0) || 1;
  return (
    <section data-testid="time-in-status">
      <button className="mb-2 flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={15} className="text-fg-faint" /> : <ChevronRight size={15} className="text-fg-faint" />}
        <h3 className="text-[15px] font-semibold">Time in status</h3>
        <span className="text-xs text-fg-muted">How long it stayed in each status</span>
      </button>
      {open && data && (
        <div className="rounded-lg border border-line bg-surface p-3">
          <div className="mb-3 flex h-2 overflow-hidden rounded-full bg-hover">
            {data.totals.map((t) => (
              <span key={t.name} title={`${t.name}: ${humanSpan(t.seconds)}`} style={{ width: `${(t.seconds / total) * 100}%`, background: t.color }} />
            ))}
          </div>
          <div className="space-y-1.5">
            {data.totals.map((t) => (
              <div key={t.name} className="flex items-center gap-2 text-[13px]" data-status-time={t.name}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
                <span className="flex-1 truncate">{t.name}</span>
                {t.visits > 1 && <span className="text-[11px] text-fg-faint">{t.visits}×</span>}
                {t.current && <span className="rounded bg-primary-soft px-1.5 text-[10px] font-semibold text-primary uppercase">now</span>}
                <span className="w-[70px] text-right font-medium tabular-nums">{humanSpan(t.seconds)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { animateMoves, cardsFirst, entryIndex, justDropped, markDrop, slideCss, smoothTransition, wholeCardListeners } from '../../lib/dnd';
import { useIncremental } from '../../lib/useIncremental';
import { CheckSquare, ChevronsLeftRight, CircleDot, GitBranch, MessageSquare, MoreHorizontal, Paperclip, Plus, Timer } from 'lucide-react';
import { toast } from 'sonner';
import { TaskTypeBadge } from '../library/TaskTypes';
import { RepeatMark } from '../library/Recurrence';
import { api, errorMessage, queryClient } from '../../lib/api';
import { taskActions, useWorkspace, type WorkspaceData } from '../../lib/hooks';
import type { Location, Task, ViewConfig } from '../../lib/types';
import { type Group, type ViewContext, arrangeSubtasks, groupCreateDefaults, groupTasks, sortTasks } from '../../lib/taskView';
import { PALETTE, cn, customId, isDone, orderBetween, formatDuration, formatMinutes } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { ColorSwatches, StatusPill, TagChip } from '../ui/misc';
import { MenuItem, Popover } from '../ui/Popover';
import { AssigneeControl, DateControl, PriorityControl, StatusControl } from '../task/controls';
import { TaskRowMenu, applyGroupDrop } from './ListView';
import { StatusEditorModal } from '../layout/StatusEditor';

interface Props {
  loc: Location;
  all: Task[];
  visible: Task[];
  config: ViewConfig;
  setConfig: (p: Partial<ViewConfig>) => void;
  ctx: ViewContext;
}

const sid = (groupKey: string, taskId: string) => `${groupKey}::${taskId}`;

/** The status set that feeds this location: a List's own set, otherwise its Space's. */
export function statusOwner(wd: WorkspaceData, loc: Location): { type: 'space' | 'list'; id: string; name: string } | null {
  if (loc.type === 'list') {
    const l = wd.listMap.get(loc.id);
    if (!l) return null;
    return l.statuses.length
      ? { type: 'list', id: l.id, name: l.name }
      : { type: 'space', id: l.spaceId, name: wd.spaceMap.get(l.spaceId)?.name ?? 'Space' };
  }
  if (loc.type === 'folder') {
    const f = wd.folderMap.get(loc.id);
    return f ? { type: 'space', id: f.spaceId, name: wd.spaceMap.get(f.spaceId)?.name ?? 'Space' } : null;
  }
  if (loc.type === 'space') return { type: 'space', id: loc.id, name: wd.spaceMap.get(loc.id)?.name ?? 'Space' };
  return null; // Everything spans several Spaces: no single place to add a status.
}
const taskOf = (id: string) => id.split('::')[1];

export function BoardView({ loc, all, visible, config, setConfig, ctx }: Props) {
  const wd = useWorkspace()!;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const cards = useMemo(
    () => (config.subtasks === 'separate' ? visible : arrangeSubtasks(all, visible, 'collapsed').roots),
    [all, visible, config.subtasks],
  );
  const groups = useMemo(
    () => groupTasks(sortTasks(cards, config.sort, config.sort2, ctx.fields), config.groupBy === 'none' ? 'status' : config.groupBy, ctx, { includeEmpty: false }),
    [cards, config.sort, config.groupBy, ctx],
  );
  const taskMap = useMemo(() => new Map(all.map((t) => [t.id, t])), [all]);
  // While dragging: the card keeps its id. `col` is the column it is in now and `entry` where it was
  // put into that column's list; inside a column the cards slide to open the gap under the pointer.
  const [drag, setDrag] = useState<{ id: string; origin: string; col: string; entry: number } | null>(null);
  const [editStatuses, setEditStatuses] = useState(false);
  const byStatus = config.groupBy === 'status' || config.groupBy === 'none';
  const owner = byStatus ? statusOwner(wd, loc) : null;
  const collapsed = new Set(config.collapsedGroups ?? []);

  const baseCols = useMemo(() => Object.fromEntries(groups.map((g) => [g.key, g.tasks.map((t) => sid(g.key, t.id))])), [groups]);
  // Column lists only change when the card enters another column (it then replaces that column's
  // copy of the same task, if any — e.g. a task with two assignees). Within a column, cards slide.
  const dragId = drag?.id;
  const dragOrigin = drag?.origin;
  const dragCol = drag?.col;
  const dragEntry = drag?.entry;
  const cols = useMemo(() => {
    if (!dragId || !dragOrigin || !dragCol || dragCol === dragOrigin) return baseCols;
    const next = { ...baseCols, [dragOrigin]: baseCols[dragOrigin].filter((x) => x !== dragId) };
    const target = (baseCols[dragCol] ?? []).filter((x) => taskOf(x) !== taskOf(dragId));
    target.splice(Math.min(dragEntry ?? 0, target.length), 0, dragId);
    next[dragCol] = target;
    return next;
  }, [baseCols, dragId, dragOrigin, dragCol, dragEntry]);
  const findCol = (id: string) => (id.startsWith('col:') ? id.slice(4) : Object.keys(cols).find((k) => cols[k].includes(id)));
  const collision = useMemo(() => cardsFirst((id) => id.startsWith('col:'), (id) => cols[id.slice(4)] ?? []), [cols]);

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const origin = id.split('::')[0];
    const home = baseCols[origin].indexOf(id);
    setDrag({ id, origin, col: origin, entry: home });
  };

  // Entering another column: the card is inserted where the pointer is.
  const onDragOver = (e: DragOverEvent) => {
    if (!drag || !e.over) return;
    const o = String(e.over.id);
    const col = findCol(o);
    if (!col || col === drag.col) return;
    const entry = col === drag.origin ? baseCols[col].indexOf(drag.id) : entryIndex(o, drag.id, cols[col] ?? [], o.startsWith('col:'));
    setDrag({ ...drag, col, entry });
  };

  const onDragEnd = async (e: DragEndEvent) => {
    const state = drag;
    markDrop();
    setDrag(null);
    if (!state || !e.over) return;
    const col = state.col;
    const listed = cols[col] ?? [];
    if (!listed.includes(state.id)) return;
    const o = String(e.over.id);
    const ids = o !== state.id && listed.includes(o) ? arrayMove(listed, listed.indexOf(state.id), listed.indexOf(o)) : listed;
    const pos = ids.indexOf(state.id);
    if (col === state.origin && baseCols[col].indexOf(state.id) === pos) return; // dropped where it was
    const task = taskMap.get(taskOf(state.id));
    const toGroup = groups.find((g) => g.key === col);
    const fromGroup = groups.find((g) => g.key === state.origin);
    if (!task || !toGroup) return;
    if (config.sort && col === state.origin) return; // a sorted column can't be reordered by hand
    const prev = taskMap.get(taskOf(ids[pos - 1] ?? ''))?.order;
    const next = taskMap.get(taskOf(ids[pos + 1] ?? ''))?.order;
    const order = config.sort ? undefined : orderBetween(prev, next);
    await applyGroupDrop(task, fromGroup, toGroup, order, wd.statusesForList);
  };

  const activeTask = drag ? taskMap.get(taskOf(drag.id)) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => (markDrop(), setDrag(null))}
    >
      <div className="flex h-full gap-3 overflow-x-auto overflow-y-hidden p-4">
        {groups.map((g) =>
          collapsed.has(g.key) ? (
            <button
              key={g.key}
              onClick={() => setConfig({ collapsedGroups: [...collapsed].filter((k) => k !== g.key) })}
              className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-xl bg-subtle py-3 hover:bg-hover"
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />
              <span className="text-xs font-semibold text-fg-muted [writing-mode:vertical-rl]">
                {g.label} · {g.tasks.length}
              </span>
            </button>
          ) : (
            <Column
              key={g.key}
              group={g}
              ids={cols[g.key] ?? []}
              taskMap={taskMap}
              loc={loc}
              onCollapse={() => setConfig({ collapsedGroups: [...collapsed, g.key] })}
              onEditStatuses={owner && g.kind === 'status' ? () => setEditStatuses(true) : undefined}
              showLocation={loc.type !== 'list'}
            />
          ),
        )}
        {owner && <AddGroupColumn owner={owner} taken={ctx.statuses.map((s) => s.color)} />}
      </div>
      {editStatuses && owner && <StatusEditorModal target={{ type: owner.type, id: owner.id }} onClose={() => setEditStatuses(false)} />}
      <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }}>
        {activeTask && (
          <div className="w-[264px] rotate-2 cursor-grabbing">
            <CardBody task={activeTask} showLocation={false} dragging />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  group,
  ids,
  taskMap,
  loc,
  onCollapse,
  onEditStatuses,
  showLocation,
}: {
  group: Group;
  ids: string[];
  taskMap: Map<string, Task>;
  loc: Location;
  onCollapse: () => void;
  onEditStatuses?: () => void;
  showLocation: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${group.key}` });
  const [adding, setAdding] = useState(false);
  // Long columns render in slices of 50 as you scroll (keeps dragging smooth).
  const { count, more, sentinel } = useIncremental(ids.length);
  const shownIds = more ? ids.slice(0, count) : ids;
  return (
    <div className={cn('flex w-[280px] shrink-0 flex-col rounded-xl bg-subtle transition-colors', isOver && 'bg-primary-soft/50')}>
      <div className="flex items-center gap-2 px-2.5 pt-2.5 pb-2" style={{ borderTop: `3px solid ${group.color}`, borderRadius: '12px 12px 0 0' }}>
        {group.kind === 'status' ? (
          <StatusPill name={group.label} color={group.color} />
        ) : group.avatar ? (
          <span className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Avatar user={group.avatar} size="xs" /> {group.label}
          </span>
        ) : (
          <span className="text-[12px] font-semibold tracking-wide uppercase" style={{ color: group.color }}>
            {group.label}
          </span>
        )}
        <span className="text-xs font-medium text-fg-faint">{ids.length}</span>
        <div className="flex-1" />
        <Popover
          placement="bottom-end"
          render={({ close }) => (
            <div className="menu w-[180px]">
              <MenuItem icon={<ChevronsLeftRight size={14} />} onClick={() => (close(), onCollapse())}>
                Collapse group
              </MenuItem>
              <MenuItem icon={<Plus size={14} />} onClick={() => (close(), setAdding(true))}>
                Add task
              </MenuItem>
              {onEditStatuses && (
                <MenuItem icon={<CircleDot size={14} />} onClick={() => (close(), onEditStatuses())}>
                  Edit statuses
                </MenuItem>
              )}
            </div>
          )}
        >
          <button className="icon-btn h-6 w-6">
            <MoreHorizontal size={14} />
          </button>
        </Popover>
        <button className="icon-btn h-6 w-6" onClick={() => setAdding(true)}>
          <Plus size={14} />
        </button>
      </div>
      <div ref={setNodeRef} data-scroll className="min-h-[60px] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {adding && <AddCard group={group} loc={loc} onDone={() => setAdding(false)} />}
        <SortableContext items={shownIds} strategy={verticalListSortingStrategy}>
          {shownIds.map((id) => {
            const t = taskMap.get(taskOf(id));
            return t ? <SortableCard key={id} id={id} task={t} showLocation={showLocation} /> : null;
          })}
        </SortableContext>
        {more && <div ref={sentinel} className="h-8 text-center text-[11px] text-fg-faint">Loading more…</div>}
        {!adding && (
          <button onClick={() => setAdding(true)} className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
            <Plus size={14} /> Add Task
          </button>
        )}
      </div>
    </div>
  );
}

function SortableCard({ id, task, showLocation }: { id: string; task: Task; showLocation: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, transition: smoothTransition, animateLayoutChanges: animateMoves });
  // The whole card is the handle (clicks still open it: a drag only starts after moving 6px).
  return (
    <div
      ref={setNodeRef}
      style={{ transform: slideCss(transform), transition }}
      {...attributes}
      {...wholeCardListeners(listeners)}
      className={cn('touch-manipulation', isDragging && 'opacity-30')}
    >
      <CardBody task={task} showLocation={showLocation} />
    </div>
  );
}

/** Card content. Memoized: while dragging, card wrappers re-render on every pointer move, the content doesn't. */
const CardBody = memo(function CardBody({ task, showLocation, dragging }: { task: Task; showLocation: boolean; dragging?: boolean }) {
  const openTask = useUI((s) => s.openTask);
  const wd = useWorkspace();
  const done = isDone(task.status.type);
  return (
    <div
      onClick={() => !justDropped() && openTask(task.id)}
      data-card={task.name}
      className={cn(
        'group relative cursor-pointer rounded-lg border border-line bg-surface p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-shadow hover:border-line-strong hover:shadow-md',
        dragging && 'shadow-pop',
      )}
    >
      {showLocation && <div className="mb-1 truncate text-[11px] text-fg-faint">{task.list.name}</div>}
      {task.tags.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1">
          {task.tags.map((t) => (
            <TagChip key={t.id} name={t.name} color={t.color} />
          ))}
        </div>
      )}
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5">
          <StatusControl task={task} variant="dot" />
        </span>
        <span className={cn('line-clamp-3 flex-1 text-[13px] leading-snug font-medium', done && 'text-fg-muted line-through')}>
          {task.typeId && (
            <span className="mr-1 inline-flex align-[-1px]">
              <TaskTypeBadge typeId={task.typeId} size={12} />
            </span>
          )}
          {task.name}
          {task.recurrence && (
            <span className="ml-1 inline-flex align-[-1px]">
              <RepeatMark task={task} />
            </span>
          )}
        </span>
      </div>
      <div className="mt-2.5 flex items-center gap-1">
        <AssigneeControl task={task} size="xs" max={3} />
        <DateControl task={task} compact className="text-[12px]" />
        <PriorityControl task={task} />
        <div className="flex-1" />
        <span className="flex items-center gap-2 text-[11px] text-fg-faint">
          {(task.timeSpent > 0 || !!task.timeEstimate) && (
            <span className="flex items-center gap-0.5" title={`Tracked${task.timeEstimate ? ' / estimated' : ''}`}>
              <Timer size={11} /> {task.timeSpent > 0 ? formatDuration(task.timeSpent) : '0m'}
              {task.timeEstimate ? <span className="text-fg-faint/80">/ {formatMinutes(task.timeEstimate)}</span> : null}
            </span>
          )}
          {task.subtaskCount > 0 && (
            <span className="flex items-center gap-0.5">
              <GitBranch size={11} /> {task.subtaskCount}
            </span>
          )}
          {task.checklistTotal > 0 && (
            <span className="flex items-center gap-0.5">
              <CheckSquare size={11} /> {task.checklistDone}/{task.checklistTotal}
            </span>
          )}
          {task.commentCount > 0 && (
            <span className="flex items-center gap-0.5">
              <MessageSquare size={11} /> {task.commentCount}
            </span>
          )}
          {task.attachmentCount > 0 && (
            <span className="flex items-center gap-0.5">
              <Paperclip size={11} /> {task.attachmentCount}
            </span>
          )}
        </span>
      </div>
      <span className="absolute top-1.5 right-1.5 hidden rounded bg-surface font-mono text-[10px] text-fg-faint group-hover:block">
        {customId(wd?.ws.prefix, task.seq)}
      </span>
      <div className="absolute right-1.5 bottom-1.5 hidden group-hover:block has-[[data-open]]:block">
        <TaskRowMenu task={task} />
      </div>
    </div>
  );
});

function AddCard({ group, loc, onDone }: { group: Group; loc: Location; onDone: () => void }) {
  const wd = useWorkspace()!;
  const [name, setName] = useState('');
  const defaults = groupCreateDefaults(group) as Record<string, any>;
  const listId = defaults.listId ?? (loc.type === 'list' ? loc.id : group.tasks[0]?.listId ?? wd.listsInLocation(loc)[0]?.id);
  const submit = async () => {
    if (!name.trim()) return onDone();
    if (!listId) return toast.error('Create a List first');
    const t = await taskActions.create({ ...defaults, listId, name: name.trim() });
    if (t) setName('');
  };
  return (
    <div className="rounded-lg border border-primary/50 bg-surface p-2 shadow-sm">
      <textarea
        autoFocus
        rows={2}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Task name…"
        className="w-full resize-none bg-transparent text-[13px] outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          if (e.key === 'Escape') onDone();
        }}
        onBlur={() => !name && onDone()}
      />
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-fg-faint">in {wd.listMap.get(listId)?.name}</span>
        <button className="btn btn-primary btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
          Save
        </button>
      </div>
    </div>
  );
}

/** ClickUp-style "+ Add group" column: type a name, press Enter, a new status column appears. */
function AddGroupColumn({ owner, taken }: { owner: { type: 'space' | 'list'; id: string; name: string }; taken: string[] }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(PALETTE[0]);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const open = () => {
    setColor(PALETTE.find((c) => !taken.includes(c)) ?? PALETTE[Math.floor(Math.random() * PALETTE.length)]);
    setName('');
    setEditing(true);
  };

  // Click outside closes the editor when nothing was typed (the color popover is portaled, so ignore it).
  useEffect(() => {
    if (!editing) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element;
      if (box.current?.contains(t) || t.closest('[data-popover]')) return;
      if (!name.trim()) setEditing(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [editing, name]);

  const submit = async () => {
    const n = name.trim();
    if (!n || saving) return;
    setSaving(true);
    try {
      await api.post(`/${owner.type === 'list' ? 'lists' : 'spaces'}/${owner.id}/statuses`, { name: n, color, type: 'active' });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      toast.success(`Status ${n.toUpperCase()} added to ${owner.name}`);
      setEditing(false);
      setName('');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (!editing)
    return (
      <div className="w-[280px] shrink-0">
        <button onClick={open} className="flex h-9 items-center gap-2 rounded-lg px-3 text-[13px] text-fg-muted hover:bg-hover hover:text-fg">
          <Plus size={15} /> Add group
        </button>
      </div>
    );
  return (
    <div ref={box} className="w-[280px] shrink-0">
      <div className="flex h-10 items-center gap-2 rounded-lg border-2 border-fg/70 bg-surface px-2.5 shadow-sm focus-within:border-primary">
        <Popover
          render={({ close }) => (
            <div className="menu w-auto">
              <ColorSwatches value={color} onChange={(c) => (setColor(c), close())} />
            </div>
          )}
        >
          <button type="button" title="Status color" className="h-4 w-4 shrink-0 rounded" style={{ background: color }} />
        </Popover>
        <input
          autoFocus
          value={name}
          disabled={saving}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') setEditing(false);
          }}
          placeholder="Status name"
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] font-medium uppercase outline-none placeholder:font-normal placeholder:normal-case placeholder:text-fg-faint"
        />
      </div>
      <p className="mt-1.5 px-1 text-[11px] text-fg-faint">
        Enter to add · Esc to cancel · adds to <span className="font-medium text-fg-muted">{owner.name}</span> statuses
      </p>
    </div>
  );
}

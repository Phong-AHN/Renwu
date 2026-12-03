import React, { memo, useMemo, useState } from 'react';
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
import { animateMoves, cardsFirst, entryIndex, justDropped, markDrop, slideCss, smoothTransition, wholeCardListeners } from '../../lib/dnd';
import { useIncremental } from '../../lib/useIncremental';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { toast } from 'sonner';
import {
  AlignLeft,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  GripVertical,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  Archive,
  ExternalLink,
} from 'lucide-react';
import { getWorkspaceData, taskActions, useWorkspace } from '../../lib/hooks';
import type { Location, Task, ViewConfig } from '../../lib/types';
import { type Group, type ViewContext, arrangeSubtasks, columnLabel, columnWidth, groupCreateDefaults, groupDropPatch, groupTasks, sortTasks } from '../../lib/taskView';
import { cn, copyToClipboard, isDone, orderBetween } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Checkbox, StatusPill, TagChip } from '../ui/misc';
import { Avatar } from '../ui/Avatar';
import { MenuItem, Popover } from '../ui/Popover';
import { confirmDialog } from '../ui/Modal';
import { StatusControl, TaskCell } from '../task/controls';
import { ListPicker } from '../task/pickers';
import { BulkBar } from './BulkBar';
import { TaskTypeBadge } from '../library/TaskTypes';
import { RepeatMark } from '../library/Recurrence';

interface Props {
  loc: Location;
  all: Task[];
  visible: Task[];
  config: ViewConfig;
  setConfig: (p: Partial<ViewConfig>) => void;
  ctx: ViewContext;
}

export async function applyGroupDrop(task: Task, from: Group | undefined, to: Group, order: number | undefined, wdStatuses: (listId: string) => any[]) {
  if (from?.key === to.key) {
    if (order !== undefined) await taskActions.update(task, { order });
    return;
  }
  const patch = groupDropPatch(to, task, wdStatuses);
  if (!patch) {
    toast.error(`Can't move here: "${to.label}" isn't available in ${task.list.name}`);
    return;
  }
  const extra = order !== undefined ? { order } : {};
  if (patch.kind === 'status') {
    await taskActions.update(task, { statusId: patch.status.id, ...extra }, { statusId: patch.status.id, status: patch.status, ...extra });
  } else if (patch.kind === 'assignee') {
    const wd = getWorkspaceData();
    const user = patch.userId ? wd?.memberMap.get(patch.userId) : null;
    await taskActions.setAssignees(task, user ? [user] : []);
    if (order !== undefined) await taskActions.update(task, extra);
  } else if (patch.kind === 'field') {
    await taskActions.setField(task, patch.fieldId, patch.value);
    if (order !== undefined) await taskActions.update(task, extra);
  } else if (patch.kind === 'patch') {
    await taskActions.update(task, { ...patch.patch, ...extra });
  } else if (order !== undefined) {
    await taskActions.update(task, extra);
  }
}

export function ListView({ loc, all, visible, config, setConfig, ctx }: Props) {
  const wd = useWorkspace()!;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  // While dragging: the row keeps its id; `col`/`index` say which group (and where) it sits in now.
  // `col` = group the row is in now, `entry` = where it was put into that group's rows; inside a group
  // the rows slide to open the gap under the pointer.
  const [drag, setDrag] = useState<{ id: string; taskId: string; origin: string; col: string; entry: number } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const { roots, children } = useMemo(() => arrangeSubtasks(all, visible, config.subtasks), [all, visible, config.subtasks]);
  const groups = useMemo(() => groupTasks(sortTasks(roots, config.sort, config.sort2, ctx.fields), config.groupBy, ctx), [roots, config.sort, config.sort2, config.groupBy, ctx]);
  const taskMap = useMemo(() => new Map(all.map((t) => [t.id, t])), [all]);
  const shownGroups = groups.filter((g, i) => g.tasks.length || config.showEmptyGroups || (i === 0 && !visible.length));
  const columns = config.columns;
  const template = `minmax(340px, 1fr) ${columns.map((c) => `${columnWidth(c, ctx.fields)}px`).join(' ')} 44px`;
  const minWidth = 380 + columns.reduce((s, c) => s + columnWidth(c, ctx.fields), 0);
  const collapsed = new Set(config.collapsedGroups ?? []);
  // Done/closed groups (e.g. COMPLETED) start collapsed like ClickUp; opening one is remembered in expandedGroups.
  const expanded = new Set(config.expandedGroups ?? []);
  const finished = (g: Group) => g.statusType === 'closed' || g.statusType === 'done';
  const isCollapsed = (g: Group) => (finished(g) ? !expanded.has(g.key) : collapsed.has(g.key));
  const toggleGroup = (g: Group) =>
    finished(g)
      ? setConfig({ expandedGroups: expanded.has(g.key) ? [...expanded].filter((k) => k !== g.key) : [...expanded, g.key] })
      : setConfig({ collapsedGroups: collapsed.has(g.key) ? [...collapsed].filter((k) => k !== g.key) : [...collapsed, g.key] });

  const toggleSelect = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Rows per group. They only change when the dragged row enters another group (where it replaces
  // that group's copy of the same task, if any); within a group, rows slide to make room.
  const dragId = drag?.id;
  const dragOrigin = drag?.origin;
  const dragCol = drag?.col;
  const dragEntry = drag?.entry;
  const shown = useMemo(() => {
    const out = new Map(groups.map((g) => [g.key, g.tasks.map((t) => ({ sid: `${g.key}::${t.id}`, task: t }))]));
    if (dragId && dragOrigin && dragCol && dragCol !== dragOrigin) {
      const home = out.get(dragOrigin) ?? [];
      const item = home.find((x) => x.sid === dragId);
      if (item) {
        out.set(dragOrigin, home.filter((x) => x.sid !== dragId));
        const target = (out.get(dragCol) ?? []).filter((x) => x.task.id !== item.task.id);
        target.splice(Math.min(dragEntry ?? 0, target.length), 0, item);
        out.set(dragCol, target);
      }
    }
    return out;
  }, [groups, dragId, dragOrigin, dragCol, dragEntry]);
  const findGroup = (id: string) => (id.startsWith('group:') ? id.slice(6) : [...shown.keys()].find((k) => shown.get(k)!.some((x) => x.sid === id)));
  const collision = useMemo(() => cardsFirst((id) => id.startsWith('group:'), (id) => (shown.get(id.slice(6)) ?? []).map((x) => x.sid)), [shown]);

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const [origin, taskId] = id.split('::');
    const index = groups.find((g) => g.key === origin)?.tasks.findIndex((t) => t.id === taskId) ?? 0;
    setDrag({ id, taskId, origin, col: origin, entry: index });
  };
  // Entering another group: the row is inserted where the pointer is.
  const onDragOver = (e: DragOverEvent) => {
    if (!drag || !e.over) return;
    const o = String(e.over.id);
    const col = findGroup(o);
    if (!col || col === drag.col) return;
    const rows = (shown.get(col) ?? []).map((x) => x.sid);
    const entry = col === drag.origin ? (groups.find((g) => g.key === col)?.tasks.findIndex((t) => t.id === drag.taskId) ?? 0) : entryIndex(o, drag.id, rows, o.startsWith('group:'));
    setDrag({ ...drag, col, entry });
  };
  const onDragEnd = async (e: DragEndEvent) => {
    const state = drag;
    markDrop();
    setDrag(null);
    if (!state || !e.over) return;
    const listed = (shown.get(state.col) ?? []).map((x) => x.sid);
    if (!listed.includes(state.id)) return;
    const o = String(e.over.id);
    const ids = o !== state.id && listed.includes(o) ? arrayMove(listed, listed.indexOf(state.id), listed.indexOf(o)) : listed;
    const pos = ids.indexOf(state.id);
    const sameGroup = state.col === state.origin;
    if (sameGroup && groups.find((g) => g.key === state.origin)?.tasks.findIndex((t) => t.id === state.taskId) === pos) return; // dropped where it was
    if (sameGroup && config.sort) return; // a sorted list can't be reordered by hand
    const task = taskMap.get(state.taskId);
    const from = groups.find((g) => g.key === state.origin);
    const to = groups.find((g) => g.key === state.col);
    if (!task || !to) return;
    const neighbour = (i: number) => taskMap.get((ids[i] ?? '').split('::')[1] ?? '')?.order;
    const order = config.sort ? undefined : orderBetween(neighbour(pos - 1), neighbour(pos + 1));
    await applyGroupDrop(task, from, to, order, wd.statusesForList);
  };

  const activeTask = drag ? taskMap.get(drag.taskId) : null;

  return (
    <div className="relative h-full min-h-0">
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => (markDrop(), setDrag(null))}
      >
        <div data-scroll className="h-full overflow-auto px-4 pb-24">
          <div style={{ minWidth }}>
            <div
              className="sticky top-0 z-10 grid h-9 items-center border-b border-line bg-app text-[11px] font-semibold tracking-wide text-fg-faint uppercase"
              style={{ gridTemplateColumns: template }}
            >
              <div className="pl-14">Name</div>
              {columns.map((c) => (
                <div key={c} className="truncate px-1">
                  {columnLabel(c, ctx.fields)}
                </div>
              ))}
              <div />
            </div>
            {shownGroups.map((g) => (
              <GroupSection
                key={g.key}
                group={g}
                items={shown.get(g.key) ?? []}
                loc={loc}
                collapsed={isCollapsed(g)}
                onToggle={() => toggleGroup(g)}
                template={template}
                columns={columns}
                childrenMap={children}
                mode={config.subtasks}
                openRows={openRows}
                toggleRow={(id) =>
                  setOpenRows((s) => {
                    const n = new Set(s);
                    if (n.has(id)) n.delete(id);
                    else n.add(id);
                    return n;
                  })
                }
                selected={selected}
                toggleSelect={toggleSelect}
                sortable={!config.sort}
                showGroupHeader={config.groupBy !== 'none'}
              />
            ))}
            {!visible.length && all.length > 0 && (
              <div className="py-10 text-center text-[13px] text-fg-muted">No tasks match the current filters.</div>
            )}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {activeTask && (
            <div className="flex h-9 cursor-grabbing items-center gap-2 rounded-md border border-primary/40 bg-surface px-3 text-[13px] shadow-pop">
              <StatusPill name={activeTask.status.name} color={activeTask.status.color} className="h-5 px-1.5 text-[9px]" />
              {activeTask.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>
      <BulkBar ids={[...selected].filter((id) => taskMap.has(id))} loc={loc} clear={() => setSelected(new Set())} />
    </div>
  );
}

function GroupSection({
  group,
  items,
  loc,
  collapsed,
  onToggle,
  template,
  columns,
  childrenMap,
  mode,
  openRows,
  toggleRow,
  selected,
  toggleSelect,
  sortable,
  showGroupHeader,
}: {
  group: Group;
  items: { sid: string; task: Task }[];
  loc: Location;
  collapsed: boolean;
  onToggle: () => void;
  template: string;
  columns: string[];
  childrenMap: Map<string, Task[]>;
  mode: ViewConfig['subtasks'];
  openRows: Set<string>;
  toggleRow: (id: string) => void;
  selected: Set<string>;
  toggleSelect: (id: string) => void;
  sortable: boolean;
  showGroupHeader: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `group:${group.key}` });
  const [adding, setAdding] = useState(false);
  // Long groups render in slices of 50 as you scroll (keeps dragging smooth).
  const { count, more, sentinel } = useIncremental(items.length);
  const rows = more ? items.slice(0, count) : items;
  const ids = rows.map((x) => x.sid);
  return (
    <div ref={setNodeRef} className={cn('mt-4 rounded-lg', isOver && 'bg-primary-soft/40')}>
      {showGroupHeader && (
        <div className="group/h flex h-9 items-center gap-2">
          <button onClick={onToggle} className="flex h-6 w-6 items-center justify-center rounded text-fg-faint hover:bg-hover">
            {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>
          {group.kind === 'status' ? (
            <StatusPill name={group.label} color={group.color} />
          ) : group.avatar ? (
            <span className="flex items-center gap-2 text-[13px] font-semibold">
              <Avatar user={group.avatar} size="sm" /> {group.label}
            </span>
          ) : (
            <span className="flex items-center gap-2 rounded-md px-2 py-0.5 text-[12px] font-semibold tracking-wide uppercase" style={{ background: `${group.color}22`, color: group.color }}>
              {group.label}
            </span>
          )}
          <span className="text-xs font-medium text-fg-faint">{items.length}</span>
          <button
            onClick={() => setAdding(true)}
            className="flex h-6 items-center gap-1 rounded px-1.5 text-xs text-fg-faint opacity-0 group-hover/h:opacity-100 hover:bg-hover hover:text-fg"
          >
            <Plus size={13} /> Add Task
          </button>
        </div>
      )}
      {!collapsed && (
        <div className="border-t border-line">
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {rows.map(({ sid, task: t }) => {
              // Subtasks render recursively, so nested levels (sub-subtasks…) stay reachable.
              const renderRow = (task: Task, depth: number, seen: Set<string>): React.ReactNode => {
                const kids = mode === 'separate' || seen.has(task.id) ? [] : (childrenMap.get(task.id) ?? []);
                const open = mode === 'expanded' ? !openRows.has(task.id) : openRows.has(task.id);
                const next = new Set(seen).add(task.id);
                return (
                  <div key={depth === 0 ? sid : task.id}>
                    <TaskRow
                      task={task}
                      sortId={depth === 0 ? sid : `${group.key}::${task.id}`}
                      template={template}
                      columns={columns}
                      depth={depth}
                      sortable={depth === 0 && sortable}
                      childCount={mode === 'separate' ? 0 : kids.length || task.subtaskCount}
                      open={open}
                      onToggleOpen={() => toggleRow(task.id)}
                      selected={selected.has(task.id)}
                      onSelect={() => toggleSelect(task.id)}
                    />
                    {open && kids.map((k) => renderRow(k, depth + 1, next))}
                  </div>
                );
              };
              return renderRow(t, 0, new Set());
            })}
          </SortableContext>
          {more && <div ref={sentinel} className="h-9 border-b border-line pl-14 text-[12px] leading-9 text-fg-faint">Loading more…</div>}
          <InlineAdd group={group} loc={loc} open={adding} setOpen={setAdding} template={template} />
        </div>
      )}
    </div>
  );
}

type RowProps = {

  task: Task;
  sortId: string;
  template: string;
  columns: string[];
  depth: number;
  sortable: boolean;
  childCount: number;
  open: boolean;
  onToggleOpen: () => void;
  selected: boolean;
  onSelect: () => void;
};

function TaskRow(props: RowProps) {
  const { task, sortId, template, sortable, selected } = props;
  const openTask = useUI((s) => s.openTask);
  const [renaming, setRenaming] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortId,
    disabled: !sortable || renaming,
    transition: smoothTransition,
    animateLayoutChanges: animateMoves,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ gridTemplateColumns: template, transform: slideCss(transform), transition }}
      className={cn(
        'group grid h-9 cursor-pointer items-center border-b border-line text-[13px] transition-colors',
        selected ? 'bg-primary-soft/60' : 'hover:bg-hover',
        isDragging && 'opacity-40',
      )}
      onClick={() => !renaming && !justDropped() && openTask(task.id)}
      data-row={task.name}
      // The whole row is the drag handle (a click still opens the task: dragging starts after 5px).
      {...(sortable ? { ...attributes, ...wholeCardListeners(listeners), role: undefined, tabIndex: undefined } : {})}
    >
      <RowCells {...props} renaming={renaming} setRenaming={setRenaming} />
    </div>
  );
}

/**
 * The cells of a row. Memoized: while dragging, rows re-render on every pointer move but their
 * content doesn't (the callbacks only close over the task id and stable setters).
 */
const RowCells = memo(
  function RowCells({
    task,
    columns,
    depth,
    sortable,
    childCount,
    open,
    onToggleOpen,
    selected,
    onSelect,
    renaming,
    setRenaming,
  }: RowProps & { renaming: boolean; setRenaming: (v: boolean) => void }) {
    const openCreateTask = useUI((s) => s.openCreateTask);
    const done = isDone(task.status.type);
    const showTagsInline = !columns.includes('tags') && task.tags.length > 0;
    return (
      <>
      <div className="flex min-w-0 items-center gap-1 pr-2" style={{ paddingLeft: Math.min(depth, 6) * 24 }}>
        <span
          onClick={(e) => e.stopPropagation()}
          className={cn('flex h-6 w-4 shrink-0 items-center justify-center text-fg-faint opacity-0', sortable && 'cursor-grab group-hover:opacity-100')}
        >
          {sortable && <GripVertical size={13} />}
        </span>
        <span className={cn('flex w-5 shrink-0 justify-center', !selected && 'opacity-0 group-hover:opacity-100')}>
          <Checkbox checked={selected} onChange={onSelect} />
        </span>
        <span className="flex w-5 shrink-0 justify-center">
          {childCount > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleOpen();
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-fg-faint hover:bg-active hover:text-fg"
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
        </span>
        <StatusControl task={task} variant="dot" />
        {renaming ? (
          <input
            autoFocus
            defaultValue={task.name}
            onClick={(e) => e.stopPropagation()}
            className="h-7 min-w-0 flex-1 rounded border border-primary bg-surface px-1.5 outline-none"
            onBlur={(e) => {
              setRenaming(false);
              const v = e.target.value.trim();
              if (v && v !== task.name) taskActions.update(task, { name: v });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setRenaming(false);
            }}
          />
        ) : (
          <span className={cn('ml-1 flex min-w-0 items-center gap-1', done && 'text-fg-muted line-through decoration-fg-faint')}>
            <TaskTypeBadge typeId={task.typeId} />
            <span className="truncate">{task.name}</span>
            <RepeatMark task={task} />
          </span>
        )}
        {!renaming && (
          <span className="ml-1.5 flex shrink-0 items-center gap-2 text-[11px] text-fg-faint">
            {childCount > 0 && (
              <span className="flex items-center gap-0.5" title="Subtasks">
                <GitBranch size={12} /> {task.subtaskDone}/{task.subtaskCount}
              </span>
            )}
            {task.checklistTotal > 0 && (
              <span className={cn('flex items-center gap-0.5', task.checklistDone === task.checklistTotal && 'text-[#00B884]')}>
                <CheckSquare size={12} /> {task.checklistDone}/{task.checklistTotal}
              </span>
            )}
            {task.description && task.description !== '<p></p>' && <AlignLeft size={12} />}
            {task.commentCount > 0 && (
              <span className="flex items-center gap-0.5">
                <MessageSquare size={12} /> {task.commentCount}
              </span>
            )}
            {task.attachmentCount > 0 && (
              <span className="flex items-center gap-0.5">
                <Paperclip size={12} /> {task.attachmentCount}
              </span>
            )}
            {showTagsInline && task.tags.slice(0, 3).map((t) => <TagChip key={t.id} name={t.name} color={t.color} />)}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1 opacity-0 group-hover:opacity-100">
          <button
            title="Rename"
            className="icon-btn h-6 w-6"
            onClick={(e) => {
              e.stopPropagation();
              setRenaming(true);
            }}
          >
            <Pencil size={12} />
          </button>
          {depth < 6 && (
            <button
              title="Add subtask"
              className="icon-btn h-6 w-6"
              onClick={(e) => {
                e.stopPropagation();
                openCreateTask({ parentId: task.id, listId: task.listId });
              }}
            >
              <Plus size={13} />
            </button>
          )}
        </span>
      </div>
      {columns.map((c) => (
        <div key={c} className="min-w-0 overflow-hidden px-1">
          <TaskCell task={task} column={c} />
        </div>
      ))}
      <div className="flex justify-center opacity-0 group-hover:opacity-100 has-[[data-open]]:opacity-100">
        <TaskRowMenu task={task} onRename={() => setRenaming(true)} />
      </div>
      </>
    );
  },
  (a, b) =>
    a.task === b.task &&
    a.columns === b.columns &&
    a.depth === b.depth &&
    a.sortable === b.sortable &&
    a.childCount === b.childCount &&
    a.open === b.open &&
    a.selected === b.selected &&
    a.renaming === b.renaming,
);

export function TaskRowMenu({ task, onRename }: { task: Task; onRename?: () => void }) {
  const openTask = useUI((s) => s.openTask);
  return (
    <Popover
      placement="bottom-end"
      render={({ close }) => (
        <div className="menu w-[210px]">
          <MenuItem icon={<ExternalLink size={14} />} onClick={() => (close(), openTask(task.id))}>
            Open
          </MenuItem>
          {onRename && (
            <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), onRename())}>
              Rename
            </MenuItem>
          )}
          <MenuItem icon={<Copy size={14} />} onClick={() => (close(), taskActions.duplicate(task))}>
            Duplicate
          </MenuItem>
          <MenuItem icon={<Link2 size={14} />} onClick={() => (close(), copyToClipboard(`${location.origin}/t/${task.id}`), toast.success('Link copied'))}>
            Copy link
          </MenuItem>
          <Popover placement="left-start" render={({ close: c2 }) => <ListPicker title="Move to" value={task.listId} onChange={(id) => (c2(), close(), taskActions.update(task, { listId: id }))} />}>
            <button className="menu-item">
              <ChevronRight size={14} className="text-fg-muted" /> <span className="flex-1">Move to…</span>
            </button>
          </Popover>
          <MenuItem
            icon={<Archive size={14} />}
            onClick={() => (close(), taskActions.update(task, { archived: !task.archived }), toast.success(task.archived ? 'Task restored' : 'Task archived'))}
          >
            {task.archived ? 'Unarchive' : 'Archive'}
          </MenuItem>
          <div className="menu-sep" />
          <MenuItem
            danger
            icon={<Trash2 size={14} />}
            onClick={async () => {
              close();
              if (await confirmDialog({ title: 'Delete task?', message: `"${task.name}" moves to the Trash for 30 days.`, confirmText: 'Delete', danger: true })) {
                await taskActions.remove(task);
                toast.success('Task deleted');
              }
            }}
          >
            Delete
          </MenuItem>
        </div>
      )}
    >
      <button className="icon-btn h-6 w-6" onClick={(e) => e.stopPropagation()}>
        <MoreHorizontal size={14} />
      </button>
    </Popover>
  );
}

function InlineAdd({ group, loc, open, setOpen, template }: { group: Group; loc: Location; open: boolean; setOpen: (v: boolean) => void; template: string }) {
  const wd = useWorkspace()!;
  const lists = wd.listsInLocation(loc);
  const defaults = groupCreateDefaults(group) as Record<string, any>;
  const [name, setName] = useState('');
  const [listId, setListId] = useState<string>(() => defaults.listId ?? group.tasks[0]?.listId ?? lists[0]?.id);
  const effectiveList = defaults.listId ?? listId ?? lists[0]?.id;
  const list = wd.listMap.get(effectiveList);

  const submit = async () => {
    if (!name.trim()) return;
    if (!effectiveList) return toast.error('Create a List first');
    const t = await taskActions.create({ ...defaults, listId: effectiveList, name: name.trim() });
    if (t) setName('');
  };

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="flex h-9 w-full items-center gap-2 border-b border-line pl-14 text-[13px] text-fg-faint hover:bg-hover hover:text-fg-muted">
        <Plus size={14} /> Add Task
      </button>
    );
  return (
    <div className="grid h-10 items-center border-b border-primary/40 bg-surface" style={{ gridTemplateColumns: template }}>
      <div className="col-span-full flex items-center gap-2 pr-3 pl-14">
        <span className="h-3 w-3 rounded-full border-2" style={{ borderColor: group.kind === 'status' ? group.color : '#87909E' }} />
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Task name — press Enter to save"
          className="h-8 flex-1 bg-transparent text-[13px] outline-none"
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') (setOpen(false), setName(''));
          }}
          onBlur={() => !name && setOpen(false)}
        />
        {!defaults.listId && lists.length > 1 && (
          <Popover render={({ close }) => <ListPicker value={effectiveList} onChange={(id) => (setListId(id), close())} />}>
            <button onMouseDown={(e) => e.preventDefault()} className="btn btn-ghost btn-sm border border-line">
              {list?.name ?? 'List'} <ChevronDown size={12} />
            </button>
          </Popover>
        )}
        <button className="btn btn-ghost btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => (setOpen(false), setName(''))}>
          Cancel
        </button>
        <button className="btn btn-primary btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
          Save
        </button>
      </div>
    </div>
  );
}

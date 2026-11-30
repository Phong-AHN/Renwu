import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { taskActions, useWorkspace } from '../../lib/hooks';
import type { Location, SortField, Task, ViewConfig } from '../../lib/types';
import { type ViewContext, arrangeSubtasks, columnLabel, columnWidth, sortTasks } from '../../lib/taskView';
import { cn, isDone } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Checkbox } from '../ui/misc';
import { StatusControl, TaskCell } from '../task/controls';
import { BulkBar } from './BulkBar';
import { TaskRowMenu } from './ListView';

const SORTABLE: Record<string, SortField> = {
  dueDate: 'dueDate',
  startDate: 'startDate',
  priority: 'priority',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  timeEstimate: 'timeEstimate',
  points: 'points',
};

export function TableView({ loc, all, visible, config, setConfig, ctx }: { loc: Location; all: Task[]; visible: Task[]; config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void; ctx: ViewContext }) {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const rows = useMemo(() => {
    const { roots, children } = arrangeSubtasks(all, visible, config.subtasks);
    const sorted = sortTasks(roots, config.sort, config.sort2, ctx.fields);
    if (config.subtasks !== 'expanded') return sorted.map((t) => ({ t, depth: 0 }));
    return sorted.flatMap((t) => [{ t, depth: 0 }, ...sortTasks(children.get(t.id) ?? [], config.sort, config.sort2, ctx.fields).map((k) => ({ t: k, depth: 1 }))]);
  }, [all, visible, config.subtasks, config.sort]);
  const columns = config.columns;
  const template = `44px 40px minmax(300px, 1fr) ${columns.map((c) => `${columnWidth(c, ctx.fields) + 16}px`).join(' ')} 40px`;
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.t.id));

  const sortBy = (col: string) => {
    const field: SortField | undefined = col === 'name' ? 'name' : SORTABLE[col];
    if (!field) return;
    setConfig({ sort: config.sort?.field === field ? (config.sort.dir === 'asc' ? { field, dir: 'desc' } : null) : { field, dir: 'asc' } });
  };
  const sortIcon = (col: string) => {
    const field = col === 'name' ? 'name' : SORTABLE[col];
    if (!field || config.sort?.field !== field) return null;
    return config.sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  const add = async () => {
    const listId = loc.type === 'list' ? loc.id : wd.listsInLocation(loc)[0]?.id;
    if (!newName.trim()) return;
    if (!listId) return toast.error('Create a List first');
    const t = await taskActions.create({ listId, name: newName.trim() });
    if (t) setNewName('');
  };

  return (
    <div className="relative h-full min-h-0">
      <div className="h-full overflow-auto pb-24">
        <div className="min-w-max">
          <div className="sticky top-0 z-10 grid h-9 border-b border-line bg-subtle text-[12px] font-medium text-fg-muted" style={{ gridTemplateColumns: template }}>
            <div className="flex items-center justify-center border-r border-line">
              <Checkbox checked={allSelected} onChange={(v) => setSelected(v ? new Set(rows.map((r) => r.t.id)) : new Set())} />
            </div>
            <div className="flex items-center justify-center border-r border-line text-fg-faint">#</div>
            <button className="flex items-center gap-1 border-r border-line px-3 text-left hover:bg-hover" onClick={() => sortBy('name')}>
              Name {sortIcon('name')}
            </button>
            {columns.map((c) => (
              <button key={c} className={cn('flex items-center gap-1 truncate border-r border-line px-2 text-left', (SORTABLE[c] && 'hover:bg-hover') || 'cursor-default')} onClick={() => sortBy(c)}>
                {columnLabel(c, ctx.fields)} {sortIcon(c)}
              </button>
            ))}
            <div />
          </div>
          {rows.map(({ t, depth }, i) => (
            <div
              key={t.id}
              className={cn('group grid h-9 border-b border-line text-[13px]', selected.has(t.id) ? 'bg-primary-soft/60' : 'hover:bg-hover/60')}
              style={{ gridTemplateColumns: template }}
            >
              <div className="flex items-center justify-center border-r border-line">
                <Checkbox
                  checked={selected.has(t.id)}
                  onChange={() =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (n.has(t.id)) n.delete(t.id);
                      else n.add(t.id);
                      return n;
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-center border-r border-line text-[11px] text-fg-faint">{i + 1}</div>
              <div className="flex min-w-0 items-center gap-2 border-r border-line px-2" style={{ paddingLeft: 8 + depth * 22 }}>
                <StatusControl task={t} variant="dot" />
                {editing === t.id ? (
                  <input
                    autoFocus
                    defaultValue={t.name}
                    className="h-7 flex-1 rounded border border-primary bg-surface px-1.5 outline-none"
                    onBlur={(e) => {
                      setEditing(null);
                      const v = e.target.value.trim();
                      if (v && v !== t.name) taskActions.update(t, { name: v });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <span onClick={() => setEditing(t.id)} className={cn('flex-1 cursor-text truncate', isDone(t.status.type) && 'text-fg-muted line-through')}>
                    {t.name}
                  </span>
                )}
                <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => openTask(t.id)} title="Open task">
                  <ExternalLink size={13} />
                </button>
              </div>
              {columns.map((c) => (
                <div key={c} className="flex min-w-0 items-center overflow-hidden border-r border-line px-1.5">
                  <TaskCell task={t} column={c} />
                </div>
              ))}
              <div className="flex items-center justify-center opacity-0 group-hover:opacity-100 has-[[data-open]]:opacity-100">
                <TaskRowMenu task={t} />
              </div>
            </div>
          ))}
          <div className="grid h-9 border-b border-line" style={{ gridTemplateColumns: template }}>
            <div className="flex items-center justify-center border-r border-line text-fg-faint">
              <Plus size={14} />
            </div>
            <div className="border-r border-line" />
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && add()}
              placeholder="+ New task (press Enter)"
              className="bg-transparent px-3 text-[13px] outline-none placeholder:text-fg-faint"
            />
          </div>
        </div>
      </div>
      <BulkBar ids={[...selected]} loc={loc} clear={() => setSelected(new Set())} />
    </div>
  );
}

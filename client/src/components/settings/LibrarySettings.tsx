import { useState } from 'react';
import { toast } from 'sonner';
import { Diamond, LayoutTemplate, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { TaskType } from '../../lib/types';
import { cn, timeAgo } from '../../lib/utils';
import { Popover } from '../ui/Popover';
import { ColorSwatches } from '../ui/misc';
import { confirmDialog, promptDialog } from '../ui/Modal';
import { useTemplates } from '../library/Templates';
import { TYPE_ICONS, TypeIcon } from '../library/TaskTypes';

function Header({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-[22px] font-bold">{title}</h1>
      <p className="text-[13px] text-fg-muted">{description}</p>
    </div>
  );
}

export function TemplatesSettings() {
  const wd = useWorkspace();
  const { data } = useTemplates();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['templates', wd?.ws.id] });
  const rename = async (id: string, name: string) => {
    const n = await promptDialog({ title: 'Rename template', defaultValue: name });
    if (!n) return;
    await api.patch(`/templates/${id}`, { name: n }).catch((e) => toast.error(errorMessage(e)));
    refresh();
  };
  const remove = async (id: string, name: string) => {
    if (!(await confirmDialog({ title: `Delete “${name}”?`, message: 'Items already created from it are not affected.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/templates/${id}`).catch((e) => toast.error(errorMessage(e)));
    refresh();
  };
  const groups = (['space', 'folder', 'list', 'task', 'doc'] as const).map((type) => ({ type, items: (data ?? []).filter((t) => t.type === type) })).filter((g) => g.items.length);
  return (
    <>
      <Header title="Templates" description="Reusable Spaces, Folders, Lists, tasks and Docs. Save one from any item’s menu (… → Save as template)." />
      {!groups.length && (
        <div className="card flex flex-col items-center gap-2 p-10 text-center text-[13px] text-fg-muted">
          <LayoutTemplate size={26} className="text-fg-faint" />
          No templates yet.
        </div>
      )}
      {groups.map((g) => (
        <div key={g.type} className="mb-5">
          <div className="mb-2 text-xs font-semibold text-fg-muted capitalize">{g.type} templates</div>
          <div className="card overflow-hidden">
            {g.items.map((t) => (
              <div key={t.id} className="group flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
                <LayoutTemplate size={15} className="text-fg-muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{t.name}</div>
                  <div className="truncate text-xs text-fg-faint">
                    {t.tasks ? `${t.tasks} task${t.tasks === 1 ? '' : 's'} · ` : ''}
                    {t.description || `saved ${timeAgo(t.createdAt)}`}
                  </div>
                </div>
                <button className="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100" onClick={() => rename(t.id, t.name)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100" onClick={() => remove(t.id, t.name)}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function TypeEditor({ value, onSave, close }: { value?: TaskType; onSave: (v: Partial<TaskType>) => Promise<void>; close: () => void }) {
  const [name, setName] = useState(value?.name ?? '');
  const [icon, setIcon] = useState(value?.icon ?? 'circle-dot');
  const [color, setColor] = useState(value?.color ?? '#7B68EE');
  const [milestone, setMilestone] = useState(value?.milestone ?? false);
  return (
    <div className="menu w-[300px] space-y-3 p-3">
      <input className="input" autoFocus placeholder="Type name, e.g. Bug" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="grid grid-cols-8 gap-1">
        {Object.keys(TYPE_ICONS).map((k) => (
          <button key={k} onClick={() => setIcon(k)} className={cn('flex h-8 items-center justify-center rounded-md', icon === k ? 'bg-primary-soft ring-1 ring-primary' : 'hover:bg-hover')}>
            <TypeIcon type={{ icon: k, color, name: k }} size={15} />
          </button>
        ))}
      </div>
      <ColorSwatches value={color} onChange={setColor} />
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" className="accent-[#7b68ee]" checked={milestone} onChange={(e) => setMilestone(e.target.checked)} />
        <Diamond size={13} className="text-fg-muted" /> Milestone (diamond on Gantt)
      </label>
      <div className="flex justify-end gap-2">
        <button className="btn btn-ghost btn-sm" onClick={close}>
          Cancel
        </button>
        <button className="btn btn-primary btn-sm" disabled={!name.trim()} onClick={() => onSave({ name: name.trim(), icon, color, milestone }).then(close)}>
          Save
        </button>
      </div>
    </div>
  );
}

export function TaskTypesSettings() {
  const wd = useWorkspace()!;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };
  const create = async (v: Partial<TaskType>) => {
    await api.post('/task-types', { workspaceId: wd.ws.id, ...v }).catch((e) => toast.error(errorMessage(e)));
    refresh();
  };
  const update = (id: string) => async (v: Partial<TaskType>) => {
    await api.patch(`/task-types/${id}`, v).catch((e) => toast.error(errorMessage(e)));
    refresh();
  };
  const remove = async (t: TaskType) => {
    if (!(await confirmDialog({ title: `Delete “${t.name}”?`, message: 'Tasks of this type become plain tasks.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/task-types/${t.id}`).catch((e) => toast.error(errorMessage(e)));
    refresh();
  };
  return (
    <>
      <Header title="Task types" description="Give tasks a type such as Bug, Feature or Milestone. Pick it from the type chip at the top of a task." />
      <div className="card overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] text-fg-muted">
          <TypeIcon type={{ icon: 'circle-dot', color: 'var(--fg-muted)', name: 'Task' }} size={15} />
          <span className="flex-1">Task (default)</span>
        </div>
        {wd.taskTypes.map((t) => (
          <div key={t.id} className="group flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
            <TypeIcon type={t} size={15} />
            <span className="flex-1 truncate font-medium">{t.name}</span>
            {t.milestone && <span className="rounded bg-hover px-1.5 py-px text-[11px] text-fg-muted">Milestone</span>}
            <Popover placement="bottom-end" render={({ close }) => <TypeEditor value={t} onSave={update(t.id)} close={close} />}>
              <button className="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100">
                <Pencil size={13} />
              </button>
            </Popover>
            <button className="icon-btn h-7 w-7 opacity-0 group-hover:opacity-100" onClick={() => remove(t)}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <Popover placement="bottom-start" render={({ close }) => <TypeEditor onSave={create} close={close} />}>
        <button className="btn btn-secondary mt-3">
          <Plus size={14} /> New task type
        </button>
      </Popover>
    </>
  );
}

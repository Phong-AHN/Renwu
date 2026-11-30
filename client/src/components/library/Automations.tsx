import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, ChevronDown, Pencil, Plus, Trash2, X, Zap } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { Location } from '../../lib/types';
import { PRIORITIES, cn, timeAgo } from '../../lib/utils';
import { Modal, ModalHeader } from '../ui/Modal';
import { confirmDialog } from '../ui/Modal';

type Rule = { type: string; [k: string]: any };
interface Automation {
  id: string;
  name: string;
  enabled: boolean;
  scopeType: Location['type'];
  scopeId: string;
  trigger: Rule;
  conditions: Rule[];
  actions: Rule[];
  runs: number;
  lastRunAt: string | null;
  lastError: string | null;
  inherited: boolean;
}
interface Run {
  id: string;
  ok: boolean;
  message: string;
  createdAt: string;
  task: { id: string; name: string } | null;
}

const TRIGGERS: { type: string; label: string }[] = [
  { type: 'task_created', label: 'Task is created' },
  { type: 'status_changed', label: 'Status changes' },
  { type: 'priority_changed', label: 'Priority changes' },
  { type: 'assignee_added', label: 'Assignee is added' },
  { type: 'tag_added', label: 'Tag is added' },
  { type: 'task_moved', label: 'Task is moved to a List' },
  { type: 'comment_added', label: 'Comment is posted' },
  { type: 'field_changed', label: 'Custom field changes' },
  { type: 'due_date_arrives', label: 'Due date arrives' },
];
const ACTIONS: { type: string; label: string }[] = [
  { type: 'change_status', label: 'Change status' },
  { type: 'set_priority', label: 'Set priority' },
  { type: 'add_assignees', label: 'Add assignees' },
  { type: 'remove_assignees', label: 'Remove all assignees' },
  { type: 'add_tag', label: 'Add tag' },
  { type: 'remove_tag', label: 'Remove tag' },
  { type: 'set_due_date', label: 'Set due date' },
  { type: 'move_to_list', label: 'Move to List' },
  { type: 'add_comment', label: 'Post a comment' },
  { type: 'create_subtask', label: 'Create a subtask' },
  { type: 'add_checklist', label: 'Add a checklist' },
  { type: 'notify', label: 'Send a notification' },
  { type: 'set_field', label: 'Set custom field' },
  { type: 'archive', label: 'Archive the task' },
];
const CONDITIONS: { type: string; label: string }[] = [
  { type: 'priority', label: 'Priority' },
  { type: 'status', label: 'Status' },
  { type: 'assignee', label: 'Assignee' },
  { type: 'no_assignee', label: 'Has no assignee' },
  { type: 'tag', label: 'Tag' },
];
const labelOf = (list: { type: string; label: string }[], t: string) => list.find((x) => x.type === t)?.label ?? t;

function Select({ value, onChange, children, className }: { value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string }) {
  return (
    <select className={cn('input h-8 py-0 pr-7', className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}

/** Small editors for the parameters of triggers, conditions and actions. */
function useOptions(loc: Location) {
  const wd = useWorkspace()!;
  return {
    statuses: wd.statusesForLocation(loc),
    members: wd.members,
    tags: wd.tags,
    lists: wd.lists,
    fields: wd.fieldsForLocation(loc),
  };
}

function TriggerParams({ rule, set, loc }: { rule: Rule; set: (p: Partial<Rule>) => void; loc: Location }) {
  const o = useOptions(loc);
  switch (rule.type) {
    case 'status_changed':
      return (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          from
          <Select value={rule.from ?? ''} onChange={(v) => set({ from: v || undefined })} className="w-[150px]">
            <option value="">any status</option>
            {o.statuses.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </Select>
          to
          <Select value={rule.to ?? ''} onChange={(v) => set({ to: v || undefined })} className="w-[210px]">
            <option value="">any status</option>
            <option value="__done__">any done/closed status</option>
            {o.statuses.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
      );
    case 'priority_changed':
      return (
        <Select value={String(rule.to ?? '')} onChange={(v) => set({ to: v === '' ? undefined : Number(v) })} className="w-[170px]">
          <option value="">to any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p.value} value={p.value}>
              to {p.label}
            </option>
          ))}
          <option value="0">cleared</option>
        </Select>
      );
    case 'assignee_added':
      return (
        <Select value={rule.userId ?? ''} onChange={(v) => set({ userId: v || undefined })} className="w-[200px]">
          <option value="">anyone</option>
          {o.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      );
    case 'tag_added':
      return (
        <Select value={rule.tagId ?? ''} onChange={(v) => set({ tagId: v || undefined })} className="w-[180px]">
          <option value="">any tag</option>
          {o.tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      );
    case 'task_moved':
      return (
        <Select value={rule.listId ?? ''} onChange={(v) => set({ listId: v || undefined })} className="w-[220px]">
          <option value="">any List</option>
          {o.lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
      );
    case 'field_changed':
      return (
        <Select value={rule.fieldId ?? ''} onChange={(v) => set({ fieldId: v || undefined })} className="w-[200px]">
          <option value="">any field</option>
          {o.fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      );
    default:
      return null;
  }
}

function ConditionParams({ rule, set, loc }: { rule: Rule; set: (p: Partial<Rule>) => void; loc: Location }) {
  const o = useOptions(loc);
  if (rule.type === 'no_assignee') return null;
  const opts =
    rule.type === 'priority'
      ? PRIORITIES.map((p) => [String(p.value), p.label])
      : rule.type === 'status'
        ? o.statuses.map((s) => [s.name, s.name])
        : rule.type === 'assignee'
          ? o.members.map((m) => [m.id, m.name])
          : o.tags.map((t) => [t.id, t.name]);
  return (
    <>
      <Select value={rule.op ?? 'is'} onChange={(v) => set({ op: v })} className="w-[90px]">
        <option value="is">is</option>
        <option value="is_not">is not</option>
      </Select>
      <Select value={String(rule.value ?? '')} onChange={(v) => set({ value: rule.type === 'priority' ? Number(v) : v })} className="w-[170px]">
        <option value="">Choose…</option>
        {opts.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </>
  );
}

function ActionParams({ rule, set, loc }: { rule: Rule; set: (p: Partial<Rule>) => void; loc: Location }) {
  const o = useOptions(loc);
  switch (rule.type) {
    case 'change_status':
      return (
        <Select value={rule.status ?? ''} onChange={(v) => set({ status: v })} className="w-[180px]">
          <option value="">Choose…</option>
          {o.statuses.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </Select>
      );
    case 'set_priority':
      return (
        <Select value={String(rule.priority ?? '')} onChange={(v) => set({ priority: v ? Number(v) : null })} className="w-[150px]">
          <option value="">No priority</option>
          {PRIORITIES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      );
    case 'add_assignees':
      return (
        <Select value={rule.userIds?.[0] ?? ''} onChange={(v) => set({ userIds: v ? [v] : [] })} className="w-[200px]">
          <option value="">Choose…</option>
          {o.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      );
    case 'add_tag':
    case 'remove_tag':
      return (
        <Select value={rule.tagId ?? ''} onChange={(v) => set({ tagId: v })} className="w-[180px]">
          <option value="">Choose…</option>
          {o.tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      );
    case 'set_due_date':
      return (
        <span className="flex items-center gap-2 text-[13px]">
          in
          <input type="number" className="input h-8 w-20" value={rule.days ?? 1} onChange={(e) => set({ days: Number(e.target.value) || 0 })} />
          day(s)
        </span>
      );
    case 'move_to_list':
      return (
        <Select value={rule.listId ?? ''} onChange={(v) => set({ listId: v })} className="w-[220px]">
          <option value="">Choose…</option>
          {o.lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
      );
    case 'add_comment':
      return <input className="input h-8 flex-1" placeholder="Comment text" value={rule.text ?? ''} onChange={(e) => set({ text: e.target.value })} />;
    case 'create_subtask':
      return <input className="input h-8 flex-1" placeholder="Subtask name" value={rule.name ?? ''} onChange={(e) => set({ name: e.target.value })} />;
    case 'add_checklist':
      return (
        <div className="flex flex-1 flex-col gap-1">
          <input className="input h-8" placeholder="Checklist name" value={rule.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
          <textarea className="input min-h-[56px] py-1.5" placeholder="One item per line" value={rule.items ?? ''} onChange={(e) => set({ items: e.target.value })} />
        </div>
      );
    case 'notify':
      return (
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <Select value={rule.to ?? 'assignees'} onChange={(v) => set({ to: v, userIds: v === 'people' ? (rule.userIds ?? []) : undefined })} className="w-[140px]">
            <option value="assignees">assignees</option>
            <option value="watchers">watchers</option>
            <option value="people">a person</option>
          </Select>
          {rule.to === 'people' && (
            <Select value={rule.userIds?.[0] ?? ''} onChange={(v) => set({ userIds: v ? [v] : [] })} className="w-[170px]">
              <option value="">Choose…</option>
              {o.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          )}
          <input className="input h-8 min-w-[160px] flex-1" placeholder="Message (optional)" value={rule.message ?? ''} onChange={(e) => set({ message: e.target.value })} />
        </div>
      );
    case 'set_field': {
      const field = o.fields.find((f) => f.id === rule.fieldId);
      return (
        <div className="flex flex-1 items-center gap-2">
          <Select value={rule.fieldId ?? ''} onChange={(v) => set({ fieldId: v, value: undefined })} className="w-[170px]">
            <option value="">Choose field…</option>
            {o.fields
              .filter((f) => ['text', 'number', 'dropdown', 'checkbox', 'url', 'email', 'currency', 'rating', 'progress'].includes(f.type))
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </Select>
          {field?.type === 'dropdown' ? (
            <Select value={rule.value ?? ''} onChange={(v) => set({ value: v || null })} className="w-[160px]">
              <option value="">(clear)</option>
              {(field.config.options ?? []).map((op) => (
                <option key={op.id} value={op.id}>
                  {op.name}
                </option>
              ))}
            </Select>
          ) : field?.type === 'checkbox' ? (
            <Select value={rule.value ? '1' : ''} onChange={(v) => set({ value: v ? true : null })} className="w-[120px]">
              <option value="1">checked</option>
              <option value="">unchecked</option>
            </Select>
          ) : field ? (
            <input
              className="input h-8 flex-1"
              placeholder="Value"
              value={rule.value ?? ''}
              onChange={(e) => set({ value: ['number', 'currency', 'rating', 'progress'].includes(field.type) ? Number(e.target.value) : e.target.value })}
            />
          ) : null}
        </div>
      );
    }
    default:
      return null;
  }
}

function Builder({ loc, initial, onDone }: { loc: Location; initial?: Automation; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [trigger, setTrigger] = useState<Rule>(initial?.trigger ?? { type: 'status_changed', to: '__done__' });
  const [conditions, setConditions] = useState<Rule[]>(initial?.conditions ?? []);
  const [actions, setActions] = useState<Rule[]>(initial?.actions ?? [{ type: 'add_comment', text: '' }]);
  const [busy, setBusy] = useState(false);
  const autoName = `When ${labelOf(TRIGGERS, trigger.type).toLowerCase()} → ${actions.map((a) => labelOf(ACTIONS, a.type).toLowerCase()).join(', ')}`;
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim() || autoName.slice(0, 120), trigger, conditions, actions };
      if (initial) await api.patch(`/automations/${initial.id}`, body);
      else await api.post('/automations', { ...body, scopeType: loc.type, scopeId: loc.id });
      queryClient.invalidateQueries({ queryKey: ['automations'] });
      toast.success('Automation saved');
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const row = 'flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2.5';
  return (
    <div className="space-y-4 p-5">
      <input className="input" placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} />
      <div>
        <div className="mb-1.5 text-xs font-semibold tracking-wide text-fg-muted uppercase">When</div>
        <div className={row}>
          <Select value={trigger.type} onChange={(v) => setTrigger({ type: v })} className="w-[220px]">
            {TRIGGERS.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </Select>
          <TriggerParams rule={trigger} set={(p) => setTrigger((x) => ({ ...x, ...p }))} loc={loc} />
        </div>
      </div>
      <div>
        <div className="mb-1.5 flex items-center text-xs font-semibold tracking-wide text-fg-muted uppercase">
          Only if <span className="ml-1 font-normal normal-case text-fg-faint">(optional)</span>
        </div>
        <div className="space-y-1.5">
          {conditions.map((c, i) => (
            <div key={i} className={row}>
              <Select value={c.type} onChange={(v) => setConditions(conditions.map((x, j) => (j === i ? { type: v } : x)))} className="w-[160px]">
                {CONDITIONS.map((t) => (
                  <option key={t.type} value={t.type}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <ConditionParams rule={c} set={(p) => setConditions(conditions.map((x, j) => (j === i ? { ...x, ...p } : x)))} loc={loc} />
              <button className="icon-btn ml-auto h-7 w-7" onClick={() => setConditions(conditions.filter((_, j) => j !== i))}>
                <X size={13} />
              </button>
            </div>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => setConditions([...conditions, { type: 'priority', op: 'is' }])}>
            <Plus size={13} /> Add condition
          </button>
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-semibold tracking-wide text-fg-muted uppercase">Then</div>
        <div className="space-y-1.5">
          {actions.map((a, i) => (
            <div key={i} className={row}>
              <Select value={a.type} onChange={(v) => setActions(actions.map((x, j) => (j === i ? { type: v } : x)))} className="w-[190px]">
                {ACTIONS.map((t) => (
                  <option key={t.type} value={t.type}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <ActionParams rule={a} set={(p) => setActions(actions.map((x, j) => (j === i ? { ...x, ...p } : x)))} loc={loc} />
              {actions.length > 1 && (
                <button className="icon-btn ml-auto h-7 w-7" onClick={() => setActions(actions.filter((_, j) => j !== i))}>
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => setActions([...actions, { type: 'set_priority' }])}>
            <Plus size={13} /> Add action
          </button>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <button className="btn btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>
          Save automation
        </button>
      </div>
    </div>
  );
}

function RunHistory({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['automation-runs', id], queryFn: () => api.get<Run[]>(`/automations/${id}/runs`) });
  if (!data) return <div className="px-3 py-2 text-xs text-fg-faint">Loading…</div>;
  if (!data.length) return <div className="px-3 py-2 text-xs text-fg-faint">Hasn’t run yet.</div>;
  return (
    <div className="max-h-[180px] overflow-y-auto px-3 pb-2">
      {data.map((r) => (
        <div key={r.id} className="flex items-center gap-2 py-1 text-xs">
          <span className={cn('h-1.5 w-1.5 rounded-full', r.ok ? 'bg-[#00B884]' : 'bg-[#E44C4C]')} />
          <span className="truncate font-medium">{r.task?.name ?? 'Deleted task'}</span>
          <span className="truncate text-fg-muted">{r.message}</span>
          <span className="ml-auto shrink-0 text-fg-faint">{timeAgo(r.createdAt)}</span>
        </div>
      ))}
    </div>
  );
}

export function AutomationsModal({ loc, onClose }: { loc: Location; onClose: () => void }) {
  const wd = useWorkspace()!;
  const { name } = wd.locationName(loc);
  const { data } = useQuery({ queryKey: ['automations', loc.type, loc.id], queryFn: () => api.get<Automation[]>(`/automations?scopeType=${loc.type}&scopeId=${loc.id}`) });
  const [editing, setEditing] = useState<Automation | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const toggle = async (a: Automation) => {
    await api.patch(`/automations/${a.id}`, { enabled: !a.enabled }).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['automations'] });
  };
  const remove = async (a: Automation) => {
    if (!(await confirmDialog({ title: `Delete “${a.name}”?`, confirmText: 'Delete', danger: true }))) return;
    await api.del(`/automations/${a.id}`).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['automations'] });
  };
  const scopeName = (a: Automation) =>
    a.scopeType === 'workspace' ? 'Workspace' : a.scopeType === 'space' ? wd.spaceMap.get(a.scopeId)?.name : a.scopeType === 'folder' ? wd.folderMap.get(a.scopeId)?.name : wd.listMap.get(a.scopeId)?.name;
  return (
    <Modal open onClose={onClose} width={760}>
      <ModalHeader title={editing ? (editing === 'new' ? 'New automation' : 'Edit automation') : `Automations · ${name}`} onClose={onClose} />
      {editing ? (
        <Builder loc={loc} initial={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />
      ) : (
        <div className="space-y-3 p-5">
          <p className="text-[13px] text-fg-muted">Automations run on every task in this {loc.type === 'workspace' ? 'Workspace' : loc.type}, including rules set on its parent locations.</p>
          {!data?.length && (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line p-8 text-center text-[13px] text-fg-muted">
              <Zap size={22} className="text-[#F8AE00]" />
              No automations yet. Let routine updates happen on their own.
            </div>
          )}
          {data?.map((a) => (
            <div key={a.id} className="overflow-hidden rounded-lg border border-line">
              <div className="flex items-center gap-3 px-3 py-2.5">
                <button
                  onClick={() => !a.inherited && toggle(a)}
                  disabled={a.inherited}
                  className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60', a.enabled ? 'bg-primary' : 'bg-line-strong')}
                  title={a.enabled ? 'On' : 'Off'}
                >
                  <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', a.enabled ? 'left-[18px]' : 'left-0.5')} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{a.name}</div>
                  <div className="flex items-center gap-1 truncate text-xs text-fg-muted">
                    {labelOf(TRIGGERS, a.trigger.type)} <ArrowRight size={11} /> {a.actions.map((x) => labelOf(ACTIONS, x.type)).join(', ')}
                    {a.conditions.length > 0 && <span className="text-fg-faint"> · {a.conditions.length} condition(s)</span>}
                  </div>
                  {a.lastError && <div className="truncate text-xs text-[#c03030]">Last error: {a.lastError}</div>}
                </div>
                {a.inherited && <span className="rounded bg-hover px-1.5 py-px text-[11px] text-fg-muted">from {scopeName(a)}</span>}
                <button className="btn btn-ghost btn-sm text-xs text-fg-muted" onClick={() => setOpen(open === a.id ? null : a.id)}>
                  {a.runs} run{a.runs === 1 ? '' : 's'} <ChevronDown size={12} className={cn('transition-transform', open === a.id && 'rotate-180')} />
                </button>
                {!a.inherited && (
                  <>
                    <button className="icon-btn h-7 w-7" onClick={() => setEditing(a)}>
                      <Pencil size={13} />
                    </button>
                    <button className="icon-btn h-7 w-7" onClick={() => remove(a)}>
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </div>
              {open === a.id && <RunHistory id={a.id} />}
            </div>
          ))}
          {wd.role !== 'guest' && (
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              <Plus size={14} /> Add automation
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

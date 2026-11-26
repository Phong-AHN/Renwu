import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { CheckSquare, ChevronRight, DollarSign, Hash, ListChecks, MoreHorizontal, Pencil, Plus, Target, Trash2, ToggleLeft } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useWorkspace } from '../lib/hooks';
import type { Goal, GoalTarget } from '../lib/types';
import { cn, formatMoney } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { PageLoader, ProgressBar, ProgressRing } from '../components/ui/misc';
import { MenuItem, Popover } from '../components/ui/Popover';
import { Modal, ModalHeader, confirmDialog } from '../components/ui/Modal';
import { ListPicker } from '../components/task/pickers';
import { GoalModal } from './Goals';

const TYPE_META = {
  number: { icon: <Hash size={15} />, label: 'Number' },
  currency: { icon: <DollarSign size={15} />, label: 'Currency' },
  boolean: { icon: <ToggleLeft size={15} />, label: 'True / False' },
  task: { icon: <ListChecks size={15} />, label: 'Tasks' },
} as const;

const refresh = () => {
  queryClient.invalidateQueries({ queryKey: ['goal'] });
  queryClient.invalidateQueries({ queryKey: ['goals'] });
};

function fmt(t: GoalTarget, v: number) {
  if (t.type === 'currency') return formatMoney(v, t.unit || 'USD');
  return `${v.toLocaleString()}${t.unit && t.type === 'number' ? ` ${t.unit}` : ''}`;
}

function TargetModal({ goalId, onClose }: { goalId: string; onClose: () => void }) {
  const wd = useWorkspace()!;
  const [type, setType] = useState<GoalTarget['type']>('number');
  const [name, setName] = useState('');
  const [start, setStart] = useState('0');
  const [target, setTarget] = useState('100');
  const [unit, setUnit] = useState('');
  const [listId, setListId] = useState<string | undefined>();
  const save = async () => {
    if (!name.trim()) return toast.error('Name the target');
    if (type === 'task' && !listId) return toast.error('Choose a List');
    try {
      await api.post(`/goals/${goalId}/targets`, {
        name,
        type,
        startValue: Number(start) || 0,
        currentValue: Number(start) || 0,
        targetValue: type === 'boolean' ? 1 : Number(target) || 1,
        unit: type === 'currency' ? unit || 'USD' : unit || null,
        listId: type === 'task' ? listId : null,
      });
      refresh();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Modal open onClose={onClose} width={500}>
      <ModalHeader title="Add target" onClose={onClose} />
      <div className="space-y-4 p-5">
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.keys(TYPE_META) as GoalTarget['type'][]).map((t) => (
            <button
              key={t}
              onClick={() => setType(t)}
              className={cn('flex flex-col items-center gap-1 rounded-lg border py-2.5 text-[12px]', type === t ? 'border-primary bg-primary-soft text-primary' : 'border-line text-fg-muted hover:bg-hover')}
            >
              {TYPE_META[t].icon}
              {TYPE_META[t].label}
            </button>
          ))}
        </div>
        <input autoFocus className="input h-9" placeholder="Target name, e.g. Monthly active users" value={name} onChange={(e) => setName(e.target.value)} />
        {(type === 'number' || type === 'currency') && (
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs text-fg-muted">
              Start
              <input className="input mt-1" type="number" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="text-xs text-fg-muted">
              Target
              <input className="input mt-1" type="number" value={target} onChange={(e) => setTarget(e.target.value)} />
            </label>
            <label className="text-xs text-fg-muted">
              {type === 'currency' ? 'Currency' : 'Unit'}
              <input className="input mt-1" placeholder={type === 'currency' ? 'USD' : 'users'} value={unit} onChange={(e) => setUnit(e.target.value)} />
            </label>
          </div>
        )}
        {type === 'task' && (
          <Popover render={({ close }) => <ListPicker value={listId} onChange={(id) => (setListId(id), close())} />}>
            <button className="input flex h-9 items-center justify-between text-left">
              {listId ? wd.listMap.get(listId)?.name : <span className="text-fg-faint">Choose a List — progress = completed tasks</span>}
              <ChevronRight size={14} className="text-fg-faint" />
            </button>
          </Popover>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={save}>
          Add target
        </button>
      </div>
    </Modal>
  );
}

function UpdateValue({ t, close }: { t: GoalTarget; close: () => void }) {
  const [v, setV] = useState(String(t.currentValue));
  const save = async () => {
    await api.patch(`/targets/${t.id}`, { currentValue: Number(v) || 0 });
    refresh();
    close();
  };
  return (
    <div className="menu w-[220px] p-2">
      <div className="menu-label px-0">Current value</div>
      <input autoFocus type="number" className="input" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <button className="btn btn-primary btn-sm mt-2 w-full" onClick={save}>
        Update
      </button>
    </div>
  );
}

export default function GoalPage() {
  const { id } = useParams();
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const { data: goal, isLoading } = useQuery({ queryKey: ['goal', id], queryFn: () => api.get<Goal>(`/goals/${id}`) });
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  if (isLoading || !goal) return <PageLoader />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-5 text-[13px]">
        <Link to="/goals" className="flex items-center gap-1.5 text-fg-muted hover:text-fg">
          <Target size={15} /> Goals
        </Link>
        <ChevronRight size={13} className="text-fg-faint" />
        {goal.folder && (
          <>
            <span className="text-fg-muted">{goal.folder}</span>
            <ChevronRight size={13} className="text-fg-faint" />
          </>
        )}
        <span className="font-semibold">{goal.name}</span>
        <div className="flex-1" />
        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
          <Pencil size={13} /> Edit
        </button>
        <button
          className="btn btn-ghost btn-sm hover:text-[#E44C4C]"
          onClick={async () => {
            if (await confirmDialog({ title: `Delete goal "${goal.name}"?`, confirmText: 'Delete', danger: true })) {
              await api.del(`/goals/${goal.id}`);
              queryClient.invalidateQueries({ queryKey: ['goals'] });
              navigate('/goals');
            }
          }}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[900px] px-6 py-8">
          <div className="flex items-start gap-6">
            <div className="relative shrink-0">
              <ProgressRing value={goal.progress} size={110} stroke={10} color={goal.color} />
              <span className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[24px] font-bold">{Math.round(goal.progress * 100)}%</span>
                <span className="text-[10px] text-fg-faint uppercase">complete</span>
              </span>
            </div>
            <div className="min-w-0 flex-1 pt-2">
              <h1 className="text-[26px] font-bold tracking-tight">{goal.name}</h1>
              {goal.description && <p className="mt-1.5 text-[14px] text-fg-muted">{goal.description}</p>}
              <div className="mt-4 flex flex-wrap items-center gap-4 text-[13px] text-fg-muted">
                <span className="flex items-center gap-2">
                  <Avatar user={goal.owner} size="sm" /> {goal.owner.name}
                </span>
                {goal.dueDate && <span>Due {format(new Date(goal.dueDate), 'MMMM d, yyyy')}</span>}
                <span>{goal.targets.length} targets</span>
              </div>
            </div>
          </div>

          <div className="mt-10 mb-3 flex items-center">
            <h2 className="flex-1 text-[16px] font-semibold">Targets</h2>
            <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
              <Plus size={14} /> Add target
            </button>
          </div>
          <div className="space-y-3">
            {goal.targets.map((t) => (
              <div key={t.id} className="card group p-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: `${goal.color}1f`, color: goal.color }}>
                    {TYPE_META[t.type].icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{t.name}</div>
                    <div className="text-xs text-fg-muted">
                      {t.type === 'task'
                        ? `${t.currentValue} of ${t.targetValue} tasks done in ${wd.listMap.get(t.listId ?? '')?.name ?? 'List'}`
                        : t.type === 'boolean'
                          ? t.currentValue >= 1
                            ? 'Done'
                            : 'Not done'
                          : `${fmt(t, t.currentValue)} of ${fmt(t, t.targetValue)}`}
                    </div>
                  </div>
                  {t.type === 'boolean' ? (
                    <button
                      onClick={() => api.patch(`/targets/${t.id}`, { currentValue: t.currentValue >= 1 ? 0 : 1 }).then(refresh)}
                      className={cn('btn btn-sm', t.currentValue >= 1 ? 'btn-primary' : 'btn-secondary')}
                    >
                      <CheckSquare size={13} /> {t.currentValue >= 1 ? 'Completed' : 'Mark done'}
                    </button>
                  ) : t.type === 'task' ? (
                    <Link to={`/l/${t.listId}`} className="btn btn-secondary btn-sm">
                      Open List
                    </Link>
                  ) : (
                    <Popover placement="bottom-end" render={({ close }) => <UpdateValue t={t} close={close} />}>
                      <button className="btn btn-secondary btn-sm">Update</button>
                    </Popover>
                  )}
                  <Popover
                    placement="bottom-end"
                    render={({ close }) => (
                      <div className="menu w-[160px]">
                        <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), api.del(`/targets/${t.id}`).then(refresh))}>
                          Delete target
                        </MenuItem>
                      </div>
                    )}
                  >
                    <button className="icon-btn opacity-0 group-hover:opacity-100">
                      <MoreHorizontal size={15} />
                    </button>
                  </Popover>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <ProgressBar value={t.progress} color={goal.color} className="h-2" />
                  <span className="w-10 text-right text-[13px] font-semibold">{Math.round(t.progress * 100)}%</span>
                </div>
              </div>
            ))}
            {!goal.targets.length && (
              <button onClick={() => setAdding(true)} className="flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed border-line py-10 text-[13px] text-fg-faint hover:border-primary/40 hover:text-primary">
                <Plus size={18} /> Add your first target
              </button>
            )}
          </div>
        </div>
      </div>
      {editing && <GoalModal goal={goal} onClose={() => setEditing(false)} />}
      {adding && <TargetModal goalId={goal.id} onClose={() => setAdding(false)} />}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { Calendar, ChevronDown, Plus, Target } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useMe, useWorkspace } from '../lib/hooks';
import type { Goal } from '../lib/types';
import { PALETTE, cn } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { ColorSwatches, EmptyState, PageLoader, ProgressBar, ProgressRing } from '../components/ui/misc';
import { Modal, ModalHeader } from '../components/ui/Modal';
import { Popover } from '../components/ui/Popover';
import { DatePicker } from '../components/ui/DatePicker';
import { AssigneeMenu } from '../components/task/pickers';

export function GoalModal({ goal, onClose }: { goal?: Goal; onClose: () => void }) {
  const wd = useWorkspace()!;
  const me = useMe();
  const navigate = useNavigate();
  const [name, setName] = useState(goal?.name ?? '');
  const [description, setDescription] = useState(goal?.description ?? '');
  const [color, setColor] = useState(goal?.color ?? PALETTE[Math.floor(Math.random() * 6)]);
  const [folder, setFolder] = useState(goal?.folder ?? '');
  const [dueDate, setDueDate] = useState<string | null>(goal?.dueDate ?? null);
  const [ownerId, setOwnerId] = useState(goal?.ownerId ?? me.id);
  const owner = wd.memberMap.get(ownerId);

  const save = async () => {
    if (!name.trim()) return toast.error('Name your goal');
    try {
      const body = { name, description, color, folder: folder || null, dueDate, ownerId };
      if (goal) await api.patch(`/goals/${goal.id}`, body);
      else {
        const g = await api.post<Goal>('/goals', { workspaceId: wd.ws.id, ...body });
        navigate(`/goals/${g.id}`);
      }
      queryClient.invalidateQueries({ queryKey: ['goals'] });
      queryClient.invalidateQueries({ queryKey: ['goal'] });
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Modal open onClose={onClose} width={520}>
      <ModalHeader title={goal ? 'Edit Goal' : 'Create Goal'} onClose={onClose} />
      <div className="space-y-4 p-5">
        <input autoFocus className="input h-10 text-[15px]" placeholder="Goal name, e.g. Reach 10K users" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea className="input h-20 resize-none py-2" placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Owner</label>
            <Popover render={({ close }) => <AssigneeMenu single title="Owner" members={wd.members} value={[ownerId]} onChange={(ids) => (ids[0] && setOwnerId(ids[0]), close())} />}>
              <button className="input flex h-9 items-center gap-2">
                <Avatar user={owner} size="xs" tooltip={false} /> {owner?.name}
              </button>
            </Popover>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Due date</label>
            <Popover render={({ close }) => <DatePicker value={dueDate} onChange={(v) => (setDueDate(v), close())} />}>
              <button className="input flex h-9 items-center gap-2 text-left">
                <Calendar size={14} className="text-fg-faint" /> {dueDate ? format(new Date(dueDate), 'MMM d, yyyy') : <span className="text-fg-faint">No due date</span>}
              </button>
            </Popover>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Folder</label>
          <input className="input h-9" placeholder="e.g. Q4 2026" value={folder} onChange={(e) => setFolder(e.target.value)} list="goal-folders" />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Color</label>
          <ColorSwatches value={color} onChange={setColor} />
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={save}>
          {goal ? 'Save' : 'Create Goal'}
        </button>
      </div>
    </Modal>
  );
}

export default function GoalsPage() {
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: goals, isLoading } = useQuery({ queryKey: ['goals', wd.ws.id], queryFn: () => api.get<Goal[]>(`/goals?workspaceId=${wd.ws.id}`) });
  const [creating, setCreating] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (params.get('new')) {
      setParams({}, { replace: true });
      setCreating(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const folders = useMemo(() => {
    const map = new Map<string, Goal[]>();
    for (const g of goals ?? []) {
      const k = g.folder || 'No folder';
      map.set(k, [...(map.get(k) ?? []), g]);
    }
    return [...map.entries()];
  }, [goals]);
  const avg = goals?.length ? goals.reduce((s, g) => s + g.progress, 0) / goals.length : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <Target size={18} className="text-fg-muted" />
        <h1 className="flex-1 text-[16px] font-semibold">Goals</h1>
        <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
          <Plus size={14} /> New Goal
        </button>
      </div>
      <datalist id="goal-folders">
        {folders.map(([f]) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <PageLoader />
        ) : !goals?.length ? (
          <EmptyState icon={<Target />} title="Set your first Goal" description="Goals keep your team aligned with measurable targets." action={<button className="btn btn-primary" onClick={() => setCreating(true)}>Create Goal</button>} />
        ) : (
          <div className="mx-auto max-w-[1100px] px-5 py-6">
            <div className="card mb-6 flex items-center gap-5 p-5">
              <div className="relative">
                <ProgressRing value={avg} size={72} stroke={7} />
                <span className="absolute inset-0 flex items-center justify-center text-[15px] font-bold">{Math.round(avg * 100)}%</span>
              </div>
              <div>
                <div className="text-[15px] font-semibold">Overall progress</div>
                <div className="text-[13px] text-fg-muted">
                  {goals.length} goals · {goals.filter((g) => g.progress >= 1).length} achieved
                </div>
              </div>
            </div>
            {folders.map(([folder, list]) => (
              <div key={folder} className="mb-6">
                <button
                  onClick={() =>
                    setClosed((s) => {
                      const n = new Set(s);
                      if (n.has(folder)) n.delete(folder);
                      else n.add(folder);
                      return n;
                    })
                  }
                  className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-fg-muted uppercase"
                >
                  <ChevronDown size={14} className={cn('transition-transform', closed.has(folder) && '-rotate-90')} /> {folder}
                  <span className="font-normal text-fg-faint">{list.length}</span>
                </button>
                {!closed.has(folder) && (
                  <div className="card overflow-hidden">
                    {list.map((g) => (
                      <button key={g.id} onClick={() => navigate(`/goals/${g.id}`)} className="flex w-full items-center gap-4 border-b border-line px-5 py-4 text-left last:border-b-0 hover:bg-hover">
                        <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: g.color }} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-semibold">{g.name}</div>
                          <div className="mt-0.5 truncate text-xs text-fg-muted">
                            {g.targets.length} target{g.targets.length !== 1 && 's'}
                            {g.dueDate && ` · Due ${format(new Date(g.dueDate), 'MMM d, yyyy')}`}
                          </div>
                        </div>
                        <div className="hidden w-[220px] items-center gap-3 md:flex">
                          <ProgressBar value={g.progress} color={g.color} className="h-2" />
                          <span className="w-10 text-right text-[13px] font-semibold">{Math.round(g.progress * 100)}%</span>
                        </div>
                        <Avatar user={g.owner} size="sm" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      {creating && <GoalModal onClose={() => setCreating(false)} />}
    </div>
  );
}

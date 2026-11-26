import { useState } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { StatusType } from '../../lib/types';
import { PALETTE, cn, uid } from '../../lib/utils';
import { Modal, ModalHeader } from '../ui/Modal';
import { Popover } from '../ui/Popover';
import { ColorSwatches } from '../ui/misc';

interface Draft {
  key: string;
  id?: string;
  name: string;
  color: string;
  type: StatusType;
}

const GROUPS: { type: StatusType; label: string; hint: string }[] = [
  { type: 'open', label: 'Not started', hint: 'Work that hasn’t begun' },
  { type: 'active', label: 'Active', hint: 'Work in progress' },
  { type: 'done', label: 'Done', hint: 'Completed, still visible' },
  { type: 'closed', label: 'Closed', hint: 'Completed & hidden by default' },
];

export function StatusEditorModal({ target, onClose }: { target: { type: 'space' | 'list'; id: string }; onClose: () => void }) {
  const wd = useWorkspace();
  const list = target.type === 'list' ? wd?.listMap.get(target.id) : undefined;
  const space = target.type === 'space' ? wd?.spaceMap.get(target.id) : list ? wd?.spaceMap.get(list.spaceId) : undefined;
  const initialInherit = target.type === 'list' && !list?.statuses.length;
  const [inherit, setInherit] = useState(initialInherit);
  const source = target.type === 'list' && list?.statuses.length ? list.statuses : space?.statuses ?? [];
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    source.map((s) => ({ key: s.id, id: initialInherit ? undefined : s.id, name: s.name, color: s.color, type: s.type })),
  );
  const [busy, setBusy] = useState(false);

  const update = (key: string, patch: Partial<Draft>) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const move = (key: string, dir: -1 | 1) =>
    setDrafts((d) => {
      const i = d.findIndex((x) => x.key === key);
      const j = i + dir;
      if (j < 0 || j >= d.length || d[j].type !== d[i].type) return d;
      const copy = [...d];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });

  const ordered = GROUPS.flatMap((g) => drafts.filter((d) => d.type === g.type));

  const save = async () => {
    if (!inherit) {
      if (!drafts.length) return toast.error('Add at least one status');
      if (drafts.some((d) => !d.name.trim())) return toast.error('Statuses need a name');
      const names = drafts.map((d) => d.name.trim().toLowerCase());
      if (new Set(names).size !== names.length) return toast.error('Status names must be unique');
    }
    setBusy(true);
    try {
      const statuses = inherit ? null : ordered.map((d) => ({ id: d.id, name: d.name.trim().toUpperCase(), color: d.color, type: d.type }));
      await api.put(target.type === 'space' ? `/spaces/${target.id}/statuses` : `/lists/${target.id}/statuses`, { statuses });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Statuses updated');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} width={560}>
      <ModalHeader title={`Edit statuses — ${target.type === 'space' ? space?.name : list?.name}`} onClose={onClose} />
      <div className="max-h-[65vh] overflow-y-auto p-5">
        {target.type === 'list' && (
          <div className="mb-4 grid grid-cols-2 gap-2">
            {[
              [true, `Inherit from Space`, space?.name],
              [false, 'Use custom statuses', 'Only for this List'],
            ].map(([val, label, hint]) => (
              <button
                key={String(val)}
                onClick={() => setInherit(val as boolean)}
                className={cn('rounded-lg border p-3 text-left', inherit === val ? 'border-primary bg-primary-soft/60' : 'border-line hover:bg-hover')}
              >
                <div className="text-[13px] font-medium">{label as string}</div>
                <div className="text-xs text-fg-muted">{hint as string}</div>
              </button>
            ))}
          </div>
        )}
        <div className={cn('space-y-4', inherit && 'pointer-events-none opacity-50')}>
          {GROUPS.map((g) => {
            const items = drafts.filter((d) => d.type === g.type);
            return (
              <div key={g.type}>
                <div className="mb-1.5 flex items-baseline gap-2">
                  <span className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{g.label}</span>
                  <span className="text-[11px] text-fg-faint">{g.hint}</span>
                </div>
                <div className="space-y-1">
                  {items.map((d) => (
                    <div key={d.key} className="group flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1">
                      <GripVertical size={14} className="text-fg-faint" />
                      <Popover render={({ close }) => <div className="menu w-auto"><ColorSwatches value={d.color} onChange={(c) => (update(d.key, { color: c }), close())} /></div>}>
                        <button className="h-4 w-4 shrink-0 rounded-full" style={{ background: d.color }} />
                      </Popover>
                      <input
                        className="h-7 flex-1 bg-transparent text-[13px] font-semibold uppercase outline-none"
                        value={d.name}
                        onChange={(e) => update(d.key, { name: e.target.value })}
                      />
                      <select
                        className="h-7 rounded border border-line bg-surface px-1 text-xs text-fg-muted"
                        value={d.type}
                        onChange={(e) => update(d.key, { type: e.target.value as StatusType })}
                      >
                        {GROUPS.map((x) => (
                          <option key={x.type} value={x.type}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                      <button className="icon-btn h-6 w-6" onClick={() => move(d.key, -1)}>
                        <ArrowUp size={13} />
                      </button>
                      <button className="icon-btn h-6 w-6" onClick={() => move(d.key, 1)}>
                        <ArrowDown size={13} />
                      </button>
                      <button className="icon-btn h-6 w-6 hover:text-[#E44C4C]" onClick={() => setDrafts((x) => x.filter((y) => y.key !== d.key))}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() =>
                      setDrafts((x) => [...x, { key: uid(), name: 'NEW STATUS', color: PALETTE[Math.floor(Math.random() * PALETTE.length)], type: g.type }])
                    }
                    className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-fg-muted hover:bg-hover hover:text-fg"
                  >
                    <Plus size={13} /> Add status
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs text-fg-faint">Tasks using a removed status are moved to the closest matching status.</p>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>
          Save
        </button>
      </div>
    </Modal>
  );
}

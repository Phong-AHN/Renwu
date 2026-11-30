import { useState } from 'react';
import { Repeat } from 'lucide-react';
import { taskActions } from '../../lib/hooks';
import type { Recurrence, Task } from '../../lib/types';
import { cn } from '../../lib/utils';
import { Popover } from '../ui/Popover';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const UNIT: Record<Recurrence['freq'], string> = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };

export function describeRecurrence(r: Recurrence) {
  const n = Math.max(1, r.interval || 1);
  let s = n === 1 ? `Every ${UNIT[r.freq]}` : `Every ${n} ${UNIT[r.freq]}s`;
  if (r.freq === 'weekly' && r.weekdays?.length) s += ` on ${r.weekdays.map((d) => WEEKDAYS[d]).join(', ')}`;
  return s;
}

function RecurrenceEditor({ task, close }: { task: Task; close: () => void }) {
  const base = task.dueDate ? new Date(task.dueDate) : new Date();
  const [r, setR] = useState<Recurrence>(
    task.recurrence ?? { freq: 'weekly', interval: 1, weekdays: [base.getDay()], on: 'done', createNew: false },
  );
  const set = (p: Partial<Recurrence>) => setR((x) => ({ ...x, ...p }));
  const save = async (value: Recurrence | null) => {
    await taskActions.update(task, { recurrence: value });
    close();
  };
  return (
    <div className="menu w-[300px] space-y-3 p-3">
      <div className="text-xs font-semibold text-fg-muted">Repeat</div>
      <div className="grid grid-cols-4 gap-1">
        {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((f) => (
          <button key={f} onClick={() => set({ freq: f })} className={cn('rounded-md py-1 text-xs capitalize', r.freq === f ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
            {f}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        Every
        <input type="number" min={1} max={365} className="input h-7 w-16 px-2" value={r.interval} onChange={(e) => set({ interval: Math.max(1, Number(e.target.value) || 1) })} />
        {UNIT[r.freq]}
        {r.interval > 1 ? 's' : ''}
      </label>
      {r.freq === 'weekly' && (
        <div className="flex gap-1">
          {WEEKDAYS.map((d, i) => {
            const on = r.weekdays?.includes(i);
            return (
              <button
                key={d}
                onClick={() => set({ weekdays: on ? (r.weekdays ?? []).filter((x) => x !== i) : [...(r.weekdays ?? []), i].sort() })}
                className={cn('h-7 flex-1 rounded-md text-[11px]', on ? 'bg-primary text-white' : 'border border-line text-fg-muted hover:bg-hover')}
              >
                {d.slice(0, 2)}
              </button>
            );
          })}
        </div>
      )}
      <div className="space-y-1 text-[13px]">
        <label className="flex items-center gap-2">
          <input type="radio" className="accent-[#7b68ee]" checked={r.on === 'done'} onChange={() => set({ on: 'done' })} /> When the task is completed
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" className="accent-[#7b68ee]" checked={r.on === 'schedule'} onChange={() => set({ on: 'schedule' })} /> On schedule (when the due date passes)
        </label>
        <label className="flex items-center gap-2 pt-1">
          <input type="checkbox" className="accent-[#7b68ee]" checked={!!r.createNew || r.on === 'schedule'} disabled={r.on === 'schedule'} onChange={(e) => set({ createNew: e.target.checked })} />
          Create a new task for each occurrence
        </label>
      </div>
      <p className="text-[11px] text-fg-faint">{r.on === 'done' && !r.createNew ? 'The task reopens with its dates moved forward and checklists reset.' : 'Each occurrence becomes its own task.'}</p>
      <div className="flex justify-between gap-2 border-t border-line pt-2">
        <button className="btn btn-ghost btn-sm" disabled={!task.recurrence} onClick={() => save(null)}>
          Remove
        </button>
        <button className="btn btn-primary btn-sm" onClick={() => save(r)}>
          Save
        </button>
      </div>
    </div>
  );
}

export function RecurrenceControl({ task }: { task: Task }) {
  return (
    <Popover placement="bottom-start" render={({ close }) => <RecurrenceEditor task={task} close={close} />}>
      <button className={cn('flex h-6 items-center gap-1 rounded px-1 text-[13px] hover:bg-hover', task.recurrence ? 'text-fg' : 'text-fg-faint')}>
        <Repeat size={13} className={task.recurrence ? 'text-primary' : ''} />
        {task.recurrence ? describeRecurrence(task.recurrence) : 'Set repeat'}
      </button>
    </Popover>
  );
}

/** Tiny indicator next to a due date in rows and cards. */
export function RepeatMark({ task }: { task: Pick<Task, 'recurrence'> }) {
  if (!task.recurrence) return null;
  return (
    <span title={describeRecurrence(task.recurrence)} className="inline-flex text-primary">
      <Repeat size={11} />
    </span>
  );
}

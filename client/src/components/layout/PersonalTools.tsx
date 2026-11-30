/* Notepad (private notes) and Reminders, opened from the top bar. */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format, isPast } from 'date-fns';
import { AlarmClock, Check, NotebookPen, Plus, Trash2, X } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import { cn } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Popover, Tooltip } from '../ui/Popover';
import { RichEditor } from '../editor/RichEditor';

export function NotepadButton() {
  const wd = useWorkspace();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['notepad', wd?.ws.id], queryFn: () => api.get<{ content: string }>(`/notepad?workspaceId=${wd!.ws.id}`), enabled: !!wd && open });
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = (content: string) => {
    clearTimeout(timer.current);
    setState('saving');
    timer.current = setTimeout(async () => {
      await api.put('/notepad', { workspaceId: wd!.ws.id, content }).catch((e) => toast.error(errorMessage(e)));
      queryClient.setQueryData(['notepad', wd!.ws.id], { content });
      setState('saved');
    }, 700);
  };
  if (!wd) return null;
  return (
    <>
      <Tooltip content="Notepad">
        <button onClick={() => setOpen(!open)} className={cn('flex h-8 w-8 items-center justify-center rounded-md text-white/75 hover:bg-white/10 hover:text-white', open && 'bg-white/15 text-white')}>
          <NotebookPen size={16} />
        </button>
      </Tooltip>
      {open && (
        <div className="fixed top-14 right-4 z-40 flex h-[460px] w-[380px] flex-col overflow-hidden rounded-xl border border-line bg-surface text-fg shadow-pop animate-pop">
          <div className="flex h-11 items-center gap-2 border-b border-line px-3">
            <NotebookPen size={15} className="text-fg-muted" />
            <span className="flex-1 text-[13px] font-semibold">Notepad</span>
            <span className="text-[11px] text-fg-faint">{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Only you can see this'}</span>
            <button className="icon-btn h-7 w-7" onClick={() => setOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {data ? <RichEditor value={data.content} onChange={save} placeholder="Jot down ideas, to-dos ( / for a checklist)…" className="min-h-[360px] text-[14px]" /> : <div className="text-xs text-fg-faint">Loading…</div>}
          </div>
        </div>
      )}
    </>
  );
}

interface Reminder {
  id: string;
  text: string;
  remindAt: string;
  done: boolean;
  task: { id: string; name: string } | null;
}

const presets = () => {
  const at = (h: number, addDays = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + addDays);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  const inHour = new Date(Date.now() + 3600_000);
  return [
    ['In 1 hour', inHour],
    ['This evening', at(18)],
    ['Tomorrow 9:00', at(9, 1)],
    ['Next week', at(9, 7)],
  ] as [string, Date][];
};

function RemindersPanel() {
  const wd = useWorkspace()!;
  const openTask = useUI((s) => s.openTask);
  const { data } = useQuery({ queryKey: ['reminders', wd.ws.id], queryFn: () => api.get<Reminder[]>(`/reminders?workspaceId=${wd.ws.id}`) });
  const [text, setText] = useState('');
  const [when, setWhen] = useState(() => format(new Date(Date.now() + 3600_000), "yyyy-MM-dd'T'HH:mm"));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['reminders'] });
  const add = async (at?: Date) => {
    if (!text.trim()) return toast.error('What should we remind you about?');
    try {
      await api.post('/reminders', { workspaceId: wd.ws.id, text: text.trim(), remindAt: (at ?? new Date(when)).toISOString() });
      setText('');
      refresh();
      toast.success('Reminder set');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const open = (data ?? []).filter((r) => !r.done);
  const done = (data ?? []).filter((r) => r.done).slice(0, 5);
  return (
    <div className="menu w-[360px] p-0 text-fg">
      <div className="space-y-2 border-b border-line p-3">
        <input autoFocus className="input" placeholder="Remind me to…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <div className="flex flex-wrap gap-1">
          {presets().map(([l, d]) => (
            <button key={l} className="rounded-md border border-line px-2 py-0.5 text-[11px] text-fg-muted hover:bg-hover" onClick={() => add(d)}>
              {l}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input type="datetime-local" className="input h-8 flex-1 text-xs" value={when} onChange={(e) => setWhen(e.target.value)} />
          <button className="btn btn-primary btn-sm" onClick={() => add()}>
            <Plus size={13} /> Add
          </button>
        </div>
      </div>
      <div className="max-h-[300px] overflow-y-auto p-1">
        {!open.length && <div className="px-3 py-5 text-center text-xs text-fg-faint">No upcoming reminders.</div>}
        {open.map((r) => (
          <div key={r.id} className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
            <button className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong hover:border-[#00B884]" onClick={() => api.patch(`/reminders/${r.id}`, { done: true }).then(refresh)} title="Done">
              <Check size={10} className="opacity-0 group-hover:opacity-60" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-[13px]">{r.text}</div>
              <div className={cn('text-[11px]', isPast(new Date(r.remindAt)) ? 'text-[#E44C4C]' : 'text-fg-faint')}>
                {format(new Date(r.remindAt), 'EEE, MMM d · HH:mm')}
                {r.task && (
                  <button className="ml-1 text-primary hover:underline" onClick={() => openTask(r.task!.id)}>
                    · {r.task.name}
                  </button>
                )}
              </div>
            </div>
            <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => api.del(`/reminders/${r.id}`).then(refresh)}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
        {done.length > 0 && <div className="menu-label">Done</div>}
        {done.map((r) => (
          <div key={r.id} className="flex items-center gap-2 px-2 py-1 text-[12px] text-fg-faint line-through">
            <Check size={11} /> {r.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export function RemindersButton() {
  const wd = useWorkspace();
  const { data } = useQuery({ queryKey: ['reminders', wd?.ws.id], queryFn: () => api.get<Reminder[]>(`/reminders?workspaceId=${wd!.ws.id}`), enabled: !!wd, refetchInterval: 60_000 });
  const due = (data ?? []).filter((r) => !r.done && isPast(new Date(r.remindAt))).length;
  if (!wd) return null;
  return (
    <Popover placement="bottom-end" render={() => <RemindersPanel />}>
      <button className="relative flex h-8 w-8 items-center justify-center rounded-md text-white/75 hover:bg-white/10 hover:text-white" title="Reminders">
        <AlarmClock size={16} />
        {due > 0 && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#F8AE00]" />}
      </button>
    </Popover>
  );
}

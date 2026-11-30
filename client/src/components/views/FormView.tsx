import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Copy, Eye, Globe, Plus, Trash2 } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { Location, View } from '../../lib/types';
import { cn, copyToClipboard } from '../../lib/utils';
import { Popover } from '../ui/Popover';
import { ListPicker } from '../task/pickers';

interface FormField {
  key: string;
  label: string;
  required?: boolean;
  help?: string;
}
interface Form {
  id: string;
  title: string;
  description: string;
  fields: FormField[];
  active: boolean;
  listId: string | null;
  publicToken: string | null;
  submissions: number;
}

const BUILT_INS: { key: string; label: string }[] = [
  { key: 'name', label: 'Title' },
  { key: 'description', label: 'Details' },
  { key: 'dueDate', label: 'Due date' },
  { key: 'priority', label: 'Priority' },
];

/** Builds a public form; every response becomes a task in the chosen List. */
export function FormView({ view, loc }: { view: View; loc: Location }) {
  const wd = useWorkspace()!;
  const { data: form } = useQuery({ queryKey: ['form', view.id], queryFn: () => api.get<Form>(`/forms/by-view/${view.id}`) });
  const [draft, setDraft] = useState<Form | null>(null);
  useEffect(() => {
    if (form) setDraft(form);
  }, [form?.id, form?.publicToken, form?.submissions]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!draft) return null;
  const fields = wd.fieldsForLocation(loc).filter((f) => ['text', 'number', 'dropdown', 'date', 'checkbox', 'url', 'email', 'currency', 'rating'].includes(f.type));
  const available = [...BUILT_INS, ...fields.map((f) => ({ key: `cf:${f.id}`, label: f.name }))].filter((o) => !draft.fields.some((x) => x.key === o.key));
  const set = (p: Partial<Form>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const setField = (i: number, p: Partial<FormField>) => set({ fields: draft.fields.map((f, j) => (j === i ? { ...f, ...p } : f)) });
  const move = (i: number, d: -1 | 1) => {
    const next = [...draft.fields];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    set({ fields: next });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(form);
  const save = async () => {
    try {
      await api.patch(`/forms/${draft.id}`, { title: draft.title, description: draft.description, fields: draft.fields, active: draft.active, listId: draft.listId });
      queryClient.invalidateQueries({ queryKey: ['form', view.id] });
      toast.success('Form saved');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const share = async (enabled: boolean) => {
    try {
      if (dirty) await save();
      await api.post(`/forms/${draft.id}/share`, { enabled });
      queryClient.invalidateQueries({ queryKey: ['form', view.id] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const url = form?.publicToken ? `${location.origin}/p/form/${form.publicToken}` : '';
  const list = draft.listId ? wd.listMap.get(draft.listId) : undefined;
  const labelOf = (key: string) => BUILT_INS.find((b) => b.key === key)?.label ?? fields.find((f) => `cf:${f.id}` === key)?.name ?? key;
  return (
    <div className="h-full overflow-y-auto bg-subtle/40">
      <div className="mx-auto flex max-w-[1100px] gap-6 px-6 py-6">
        <div className="min-w-0 flex-1 space-y-4">
          <div className="card space-y-3 p-5">
            <input className="w-full bg-transparent text-[22px] font-bold outline-none" placeholder="Form title" value={draft.title} onChange={(e) => set({ title: e.target.value })} />
            <textarea className="input min-h-[60px] py-2" placeholder="Description shown above the questions" value={draft.description} onChange={(e) => set({ description: e.target.value })} />
          </div>
          {draft.fields.map((f, i) => (
            <div key={f.key} className="card flex items-start gap-3 p-4">
              <div className="flex flex-col">
                <button className="icon-btn h-6 w-6" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={12} />
                </button>
                <button className="icon-btn h-6 w-6" disabled={i === draft.fields.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={12} />
                </button>
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-[11px] font-semibold tracking-wide text-fg-faint uppercase">{labelOf(f.key)}</div>
                <input className="input h-8" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} placeholder="Question" />
                <input className="input h-8 text-xs" value={f.help ?? ''} onChange={(e) => setField(i, { help: e.target.value })} placeholder="Help text (optional)" />
              </div>
              <label className="flex items-center gap-1.5 pt-6 text-xs text-fg-muted">
                <input type="checkbox" className="accent-[#7b68ee]" checked={!!f.required || f.key === 'name'} disabled={f.key === 'name'} onChange={(e) => setField(i, { required: e.target.checked })} /> Required
              </label>
              {f.key !== 'name' && (
                <button className="icon-btn mt-5 h-7 w-7" onClick={() => set({ fields: draft.fields.filter((_, j) => j !== i) })}>
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
          {available.length > 0 && (
            <Popover
              render={({ close }) => (
                <div className="menu w-[240px]">
                  <div className="menu-label">Add a question</div>
                  {available.map((o) => (
                    <button key={o.key} className="menu-item" onClick={() => (close(), set({ fields: [...draft.fields, { key: o.key, label: o.label }] }))}>
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
            >
              <button className="btn btn-secondary">
                <Plus size={14} /> Add question
              </button>
            </Popover>
          )}
        </div>
        <div className="w-[300px] shrink-0 space-y-4">
          <div className="card space-y-3 p-4">
            <div className="text-xs font-semibold text-fg-muted">Responses create tasks in</div>
            <Popover render={({ close }) => <ListPicker value={draft.listId ?? undefined} onChange={(id) => (set({ listId: id }), close())} />}>
              <button className="btn btn-secondary w-full justify-start">{list?.name ?? 'Choose a List'}</button>
            </Popover>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="accent-[#7b68ee]" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> Accepting responses
            </label>
            <div className="text-xs text-fg-muted">{form?.submissions ?? 0} response(s) so far</div>
            <button className="btn btn-primary w-full" disabled={!dirty} onClick={save}>
              Save form
            </button>
          </div>
          <div className="card space-y-3 p-4">
            <div className="flex items-center gap-2">
              <Globe size={15} className={url ? 'text-[#00B884]' : 'text-fg-muted'} />
              <span className="flex-1 text-[13px] font-semibold">Public link</span>
              <button onClick={() => share(!url)} className={cn('relative h-5 w-9 rounded-full transition-colors', url ? 'bg-[#00B884]' : 'bg-line-strong')}>
                <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', url ? 'left-[18px]' : 'left-0.5')} />
              </button>
            </div>
            <p className="text-xs text-fg-muted">Anyone with the link can submit — no account needed.</p>
            {url && (
              <>
                <div className="flex gap-1.5">
                  <input readOnly className="input h-8 flex-1 font-mono text-[11px]" value={url} onFocus={(e) => e.target.select()} />
                  <button className="btn btn-secondary btn-sm" onClick={() => (copyToClipboard(url), toast.success('Link copied'))}>
                    <Copy size={13} />
                  </button>
                </div>
                <a className="btn btn-ghost btn-sm w-full" href={url} target="_blank" rel="noreferrer">
                  <Eye size={13} /> Open form
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

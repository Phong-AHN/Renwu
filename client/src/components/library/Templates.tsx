import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { toast } from 'sonner';
import { LayoutTemplate, Loader2, Search } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { Template, TemplateType } from '../../lib/types';
import { timeAgo } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Modal, ModalHeader } from '../ui/Modal';

const LABEL: Record<TemplateType, string> = { task: 'Task', list: 'List', folder: 'Folder', space: 'Space', doc: 'Doc' };

/* ----------------------------- Save as template ----------------------------- */

interface SaveRequest {
  type: TemplateType;
  sourceId: string;
  name: string;
}
const useSaveTemplate = create<{ req: SaveRequest | null; open: (r: SaveRequest) => void; close: () => void }>((set) => ({
  req: null,
  open: (req) => set({ req }),
  close: () => set({ req: null }),
}));
export const saveAsTemplate = (type: TemplateType, sourceId: string, name: string) => useSaveTemplate.getState().open({ type, sourceId, name });

/** Mounted once in the app shell. */
export function SaveTemplateHost() {
  const { req, close } = useSaveTemplate();
  if (!req) return null;
  return <SaveTemplateModal req={req} onClose={close} />;
}

function SaveTemplateModal({ req, onClose }: { req: SaveRequest; onClose: () => void }) {
  const wd = useWorkspace();
  const [name, setName] = useState(`${req.name} template`);
  const [description, setDescription] = useState('');
  const [includeDates, setDates] = useState(false);
  const [includeAssignees, setAssignees] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/templates', { type: req.type, sourceId: req.sourceId, name, description, includeDates, includeAssignees });
      queryClient.invalidateQueries({ queryKey: ['templates', wd?.ws.id] });
      toast.success('Template saved');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} width={460}>
      <ModalHeader title={`Save ${LABEL[req.type]} as template`} onClose={onClose} />
      <div className="space-y-3 p-5">
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-fg-muted">Template name</span>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-fg-muted">Description (optional)</span>
          <textarea className="input min-h-[64px] py-2" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {req.type !== 'doc' && (
          <div className="space-y-1.5 text-[13px]">
            <p className="text-xs text-fg-muted">Included: subtasks, descriptions, checklists, tags, priorities, custom fields{req.type !== 'task' ? ', statuses, Lists' : ''}.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#7b68ee]" checked={includeDates} onChange={(e) => setDates(e.target.checked)} /> Keep dates
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#7b68ee]" checked={includeAssignees} onChange={(e) => setAssignees(e.target.checked)} /> Keep assignees
            </label>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={save}>
          {busy && <Loader2 size={14} className="animate-spin" />} Save template
        </button>
      </div>
    </Modal>
  );
}

/* ----------------------------- Use a template ----------------------------- */

export function useTemplates(type?: TemplateType) {
  const wd = useWorkspace();
  return useQuery({
    queryKey: ['templates', wd?.ws.id, type ?? 'all'],
    queryFn: () => api.get<Template[]>(`/templates?workspaceId=${wd!.ws.id}${type ? `&type=${type}` : ''}`),
    enabled: !!wd,
  });
}

export interface ApplyTarget {
  listId?: string;
  parentId?: string | null;
  spaceId?: string;
  folderId?: string | null;
  docParentId?: string | null;
}

export async function applyTemplate(t: Template, target: ApplyTarget, name?: string) {
  const id = toast.loading(`Creating from “${t.name}”…`);
  try {
    const res = await api.post<{ id: string; type: TemplateType; tasks: number }>(`/templates/${t.id}/apply`, { ...target, name: name || undefined });
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['bootstrap'] }), queryClient.invalidateQueries({ queryKey: ['tasks'] }), queryClient.invalidateQueries({ queryKey: ['docs'] })]);
    toast.success(`Created from template${res.tasks ? ` · ${res.tasks} task${res.tasks === 1 ? '' : 's'}` : ''}`, { id });
    return res;
  } catch (e) {
    toast.error(errorMessage(e), { id });
    return null;
  }
}

/** Popover body listing templates of one type; picking one applies it to `target`. */
export function TemplateMenu({ type, target, onDone }: { type: TemplateType; target: ApplyTarget; onDone?: (res: { id: string; type: TemplateType }) => void }) {
  const { data, isLoading } = useTemplates(type);
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const openTask = useUI((s) => s.openTask);
  const list = (data ?? []).filter((t) => t.name.toLowerCase().includes(q.toLowerCase()));
  const pick = async (t: Template) => {
    const res = await applyTemplate(t, target);
    if (!res) return;
    if (onDone) return onDone(res);
    if (res.type === 'task') openTask(res.id);
    if (res.type === 'list') navigate(`/l/${res.id}`);
    if (res.type === 'folder') navigate(`/f/${res.id}`);
    if (res.type === 'space') navigate(`/s/${res.id}`);
    if (res.type === 'doc') navigate(`/docs/${res.id}`);
  };
  return (
    <div className="menu w-[300px]">
      <div className="relative mb-1">
        <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-faint" />
        <input autoFocus className="input pl-7" placeholder={`Search ${LABEL[type]} templates…`} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu-label">{LABEL[type]} templates</div>
      {isLoading && <div className="px-2 py-3 text-center text-xs text-fg-faint">Loading…</div>}
      {list.map((t) => (
        <button key={t.id} className="menu-item items-start py-1.5" onClick={() => pick(t)}>
          <LayoutTemplate size={14} className="mt-0.5 text-fg-muted" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{t.name}</span>
            <span className="block truncate text-[11px] text-fg-faint">
              {t.tasks ? `${t.tasks} task${t.tasks === 1 ? '' : 's'} · ` : ''}
              {t.description || `saved ${timeAgo(t.createdAt)}`}
            </span>
          </span>
        </button>
      ))}
      {!isLoading && !list.length && (
        <div className="px-2 py-3 text-center text-xs text-fg-faint">
          No {LABEL[type]} templates yet. Use “Save as template” on any {LABEL[type].toLowerCase()}.
        </div>
      )}
    </div>
  );
}

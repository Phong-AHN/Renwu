import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Lock } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import { useUI } from '../../store/ui';
import { PALETTE, cn } from '../../lib/utils';
import { Modal, ModalHeader } from '../ui/Modal';
import { ColorSwatches, SpaceIcon, StatusPill } from '../ui/misc';

export type CreateKind = 'space' | 'folder' | 'list';

const TEMPLATES = [
  {
    id: 'simple',
    name: 'Simple',
    statuses: [
      { name: 'TO DO', color: '#87909E', type: 'open' },
      { name: 'IN PROGRESS', color: '#5F55EE', type: 'active' },
      { name: 'COMPLETE', color: '#008844', type: 'closed' },
    ],
  },
  {
    id: 'scrum',
    name: 'Scrum',
    statuses: [
      { name: 'BACKLOG', color: '#87909E', type: 'open' },
      { name: 'IN PROGRESS', color: '#5F55EE', type: 'active' },
      { name: 'IN REVIEW', color: '#F8AE00', type: 'active' },
      { name: 'DONE', color: '#00B884', type: 'done' },
      { name: 'CLOSED', color: '#008844', type: 'closed' },
    ],
  },
  {
    id: 'kanban',
    name: 'Kanban',
    statuses: [
      { name: 'OPEN', color: '#87909E', type: 'open' },
      { name: 'READY', color: '#0AB4FF', type: 'active' },
      { name: 'DOING', color: '#5F55EE', type: 'active' },
      { name: 'BLOCKED', color: '#E44C4C', type: 'active' },
      { name: 'DONE', color: '#008844', type: 'closed' },
    ],
  },
  {
    id: 'content',
    name: 'Content',
    statuses: [
      { name: 'IDEA', color: '#87909E', type: 'open' },
      { name: 'WRITING', color: '#5F55EE', type: 'active' },
      { name: 'EDITING', color: '#F8AE00', type: 'active' },
      { name: 'PUBLISHED', color: '#00B884', type: 'closed' },
    ],
  },
];

export function CreateLocationModal({
  kind,
  spaceId: initialSpace,
  folderId,
  onClose,
}: {
  kind: CreateKind;
  spaceId?: string;
  folderId?: string | null;
  onClose: () => void;
}) {
  const wd = useWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [color, setColor] = useState(PALETTE[Math.floor(Math.random() * 8)]);
  const [template, setTemplate] = useState('simple');
  const [isPrivate, setPrivate] = useState(false);
  const [spaceId, setSpaceId] = useState(initialSpace ?? wd?.spaces[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  if (!wd) return null;

  const submit = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (kind === 'space') {
        const s = await api.post<{ id: string }>('/spaces', {
          workspaceId: wd.ws.id,
          name,
          color,
          private: isPrivate,
          statuses: TEMPLATES.find((t) => t.id === template)!.statuses,
        });
        await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
        navigate(`/s/${s.id}`);
      } else if (kind === 'folder') {
        const f = await api.post<{ id: string }>('/folders', { spaceId, name });
        expandInSidebar(spaceId);
        await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
        navigate(`/f/${f.id}`);
      } else {
        const l = await api.post<{ id: string }>('/lists', { spaceId, folderId: folderId ?? null, name, color });
        expandInSidebar(spaceId);
        if (folderId) expandInSidebar(folderId);
        await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
        navigate(`/l/${l.id}`);
      }
      toast.success(`${kind[0].toUpperCase() + kind.slice(1)} created`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const title = kind === 'space' ? 'Create a Space' : kind === 'folder' ? 'Create Folder' : 'Create List';
  return (
    <Modal open onClose={onClose} width={kind === 'space' ? 560 : 460}>
      <ModalHeader title={title} onClose={onClose} />
      <div className="space-y-4 p-5">
        {kind === 'space' && (
          <p className="-mt-1 text-[13px] text-fg-muted">A Space represents teams, departments, or groups, each with its own Lists, workflows, and settings.</p>
        )}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">{kind === 'space' ? 'Icon & name' : 'Name'}</label>
          <div className="flex items-center gap-2">
            {kind === 'space' && <SpaceIcon name={name || 'S'} color={color} size={36} className="text-base" />}
            <input
              autoFocus
              className="input h-9"
              placeholder={kind === 'space' ? 'e.g. Marketing, Engineering, HR' : kind === 'folder' ? 'e.g. Campaigns' : 'e.g. Project, List of items, Campaign'}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </div>
        </div>
        {kind !== 'space' && !initialSpace && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Space</label>
            <select className="input h-9" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
              {wd.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {kind !== 'folder' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Color</label>
            <ColorSwatches value={color} onChange={setColor} />
          </div>
        )}
        {kind === 'space' && (
          <>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Workflow template</label>
              <div className="grid grid-cols-2 gap-2">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTemplate(t.id)}
                    className={cn(
                      'rounded-lg border p-2.5 text-left transition-colors',
                      template === t.id ? 'border-primary bg-primary-soft/60' : 'border-line hover:bg-hover',
                    )}
                  >
                    <div className="mb-1.5 text-[13px] font-semibold">{t.name}</div>
                    <div className="flex flex-wrap gap-1">
                      {t.statuses.map((s) => (
                        <StatusPill key={s.name} name={s.name} color={s.color} className="h-5 px-1.5 text-[9px]" />
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-line p-3">
              <span className="flex items-center gap-2 text-[13px]">
                <Lock size={15} className="text-fg-muted" />
                <span>
                  <span className="font-medium">Make private</span>
                  <span className="block text-xs text-fg-muted">Only you and invited members have access</span>
                </span>
              </span>
              <input type="checkbox" className="h-4 w-4 accent-[#7b68ee]" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
            </label>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={submit}>
          {kind === 'space' ? 'Create Space' : 'Create'}
        </button>
      </div>
    </Modal>
  );
}

function expandInSidebar(id: string) {
  useUI.getState().setExpanded(id, true);
}

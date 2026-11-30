import { useState } from 'react';
import { toast } from 'sonner';
import { Globe, Lock, Plus, X } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { Space } from '../../lib/types';
import { cn } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';
import { Modal, ModalHeader } from '../ui/Modal';
import { Popover } from '../ui/Popover';
import { AssigneeMenu } from '../task/pickers';

/**
 * Space sharing, ClickUp-style: a Space is either visible to everyone in the workspace (except guests)
 * or private. People added here can always see it — that's how private Spaces and guests get access.
 */
export function ShareSpaceModal({ space, onClose }: { space: Space; onClose: () => void }) {
  const wd = useWorkspace()!;
  const isAdmin = wd.role === 'owner' || wd.role === 'admin';
  const [isPrivate, setPrivate] = useState(space.private);
  const [ids, setIds] = useState<string[]>(space.memberIds ?? []);
  const [busy, setBusy] = useState(false);
  const people = wd.members.filter((m) => ids.includes(m.id));
  const admins = wd.members.filter((m) => m.role === 'owner' || m.role === 'admin');
  const guests = wd.members.filter((m) => m.role === 'guest');

  const save = async () => {
    setBusy(true);
    try {
      if (isPrivate !== space.private) await api.patch(`/spaces/${space.id}`, { private: isPrivate });
      await api.put(`/spaces/${space.id}/members`, { userIds: ids });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Sharing updated');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} width={520}>
      <ModalHeader title={`Share “${space.name}”`} onClose={onClose} />
      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-2">
          {[
            { value: false, icon: <Globe size={16} />, title: 'Workspace', hint: 'Every member can see it' },
            { value: true, icon: <Lock size={16} />, title: 'Private', hint: 'Only admins and people added below' },
          ].map((o) => (
            <button
              key={String(o.value)}
              disabled={!isAdmin}
              onClick={() => setPrivate(o.value)}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border p-3 text-left disabled:cursor-not-allowed',
                isPrivate === o.value ? 'border-primary bg-primary-soft/50' : 'border-line hover:bg-hover',
              )}
            >
              <span className={cn('mt-0.5', isPrivate === o.value ? 'text-primary' : 'text-fg-muted')}>{o.icon}</span>
              <span>
                <span className="block text-[13px] font-semibold">{o.title}</span>
                <span className="block text-xs text-fg-muted">{o.hint}</span>
              </span>
            </button>
          ))}
        </div>

        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-xs font-semibold text-fg-muted">{isPrivate ? 'People with access' : 'Shared with (guests and others)'}</span>
            <div className="flex-1" />
            {isAdmin && (
              <Popover
                placement="bottom-end"
                render={() => <AssigneeMenu title="Share with" members={wd.members.filter((m) => m.role !== 'owner' && m.role !== 'admin')} value={ids} onChange={setIds} />}
              >
                <button className="btn btn-ghost btn-sm">
                  <Plus size={13} /> Add people
                </button>
              </Popover>
            )}
          </div>
          <div className="max-h-[260px] overflow-y-auto rounded-lg border border-line">
            {admins.map((m) => (
              <div key={m.id} className="flex items-center gap-2.5 border-b border-line px-3 py-2 text-[13px]">
                <Avatar user={m} size="sm" />
                <span className="flex-1 truncate">{m.name}</span>
                <span className="text-xs text-fg-faint capitalize">{m.role} · always</span>
              </div>
            ))}
            {people.map((m) => (
              <div key={m.id} className="group flex items-center gap-2.5 border-b border-line px-3 py-2 text-[13px] last:border-b-0">
                <Avatar user={m} size="sm" />
                <span className="flex-1 truncate">{m.name}</span>
                <span className="text-xs text-fg-faint capitalize">{m.role}</span>
                {isAdmin && (
                  <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" title="Remove access" onClick={() => setIds(ids.filter((x) => x !== m.id))}>
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            {!people.length && <div className="px-3 py-3 text-center text-xs text-fg-faint">Nobody added yet</div>}
          </div>
          <p className="mt-2 text-xs text-fg-faint">
            {isPrivate
              ? 'Members not listed here won’t see this Space, its Lists or its tasks.'
              : `All members can see this Space.${guests.length ? ' Guests only see it if they are added here.' : ''}`}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          {isAdmin ? 'Cancel' : 'Close'}
        </button>
        {isAdmin && (
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            Save
          </button>
        )}
      </div>
    </Modal>
  );
}

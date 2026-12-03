/* Settings → People → Teams: groups of people you can @mention or assign in one go. */
import { useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Trash2, UsersRound } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import type { UserGroup } from '../../lib/types';
import { PALETTE, cn } from '../../lib/utils';
import { Avatar, AvatarGroup } from '../ui/Avatar';
import { ColorSwatches } from '../ui/misc';
import { Modal, ModalHeader, confirmDialog } from '../ui/Modal';

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

export function TeamsSettings() {
  const wd = useWorkspace()!;
  const admin = wd.role === 'owner' || wd.role === 'admin';
  const [editing, setEditing] = useState<UserGroup | 'new' | null>(null);
  const remove = async (g: UserGroup) => {
    if (!(await confirmDialog({ title: `Delete the team “${g.name}”?`, message: 'People stay in the workspace; only the team goes away.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/workspaces/${wd.ws.id}/groups/${g.id}`).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  };
  return (
    <div className="card mt-6 overflow-hidden" data-testid="teams">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <UsersRound size={16} className="text-fg-muted" />
        <div className="flex-1">
          <div className="text-[14px] font-semibold">Teams</div>
          <div className="text-xs text-fg-muted">Mention @team to notify everyone in it, or assign a team to add all its people.</div>
        </div>
        {admin && (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
            <Plus size={14} /> New team
          </button>
        )}
      </div>
      {wd.groups.length ? (
        wd.groups.map((g) => (
          <div key={g.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0" data-team-row={g.handle}>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-[13px] font-bold text-white" style={{ background: g.color }}>
              {g.name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{g.name}</div>
              <div className="text-xs text-fg-faint">
                @{g.handle} · {g.memberIds.length} {g.memberIds.length === 1 ? 'person' : 'people'}
              </div>
            </div>
            <AvatarGroup users={g.memberIds.map((id) => wd.memberMap.get(id)).filter((m): m is NonNullable<typeof m> => !!m)} size="xs" max={5} />
            {admin && (
              <>
                <button className="icon-btn h-7 w-7" title="Edit" onClick={() => setEditing(g)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-btn h-7 w-7" title="Delete" onClick={() => remove(g)}>
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </div>
        ))
      ) : (
        <div className="px-4 py-6 text-center text-[13px] text-fg-faint">No teams yet{admin ? ' — create one for Design, Marketing, Dev…' : ''}</div>
      )}
      {editing && <TeamEditor team={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TeamEditor({ team, onClose }: { team: UserGroup | null; onClose: () => void }) {
  const wd = useWorkspace()!;
  const [name, setName] = useState(team?.name ?? '');
  const [handle, setHandle] = useState(team?.handle ?? '');
  const [handleTouched, setHandleTouched] = useState(!!team);
  const [color, setColor] = useState(team?.color ?? PALETTE[Math.floor(Math.random() * PALETTE.length)]);
  const [ids, setIds] = useState<string[]>(team?.memberIds ?? []);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const shownHandle = handleTouched ? handle : slug(name);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), handle: shownHandle || undefined, color, memberIds: ids };
      if (team) await api.patch(`/workspaces/${wd.ws.id}/groups/${team.id}`, body);
      else await api.post(`/workspaces/${wd.ws.id}/groups`, body);
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      toast.success(team ? 'Team saved' : `Team @${shownHandle} created`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const people = wd.members.filter((m) => m.role !== 'guest' && (m.name + m.email).toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal open onClose={onClose} width={480}>
      <ModalHeader title={team ? 'Edit team' : 'New team'} onClose={onClose} />
      <div className="space-y-3 p-5">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-fg-muted">Name</span>
          <input autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Design" data-testid="team-name" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-fg-muted">Mention handle</span>
          <div className="flex items-center rounded-md border border-line bg-surface focus-within:border-primary">
            <span className="pl-2.5 text-fg-faint">@</span>
            <input
              className="h-9 flex-1 bg-transparent px-1 text-[13px] outline-none"
              value={shownHandle}
              onChange={(e) => (setHandleTouched(true), setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')))}
              placeholder="design"
            />
          </div>
        </label>
        <div>
          <span className="mb-1 block text-xs font-medium text-fg-muted">Color</span>
          <ColorSwatches value={color} onChange={setColor} />
        </div>
        <div>
          <span className="mb-1 block text-xs font-medium text-fg-muted">People ({ids.length})</span>
          <input className="input mb-1.5 h-8" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-[220px] overflow-y-auto rounded-md border border-line">
            {people.map((m) => {
              const on = ids.includes(m.id);
              return (
                <label key={m.id} className={cn('flex cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-hover', on && 'bg-primary-soft/40')}>
                  <input type="checkbox" className="accent-[#7b68ee]" checked={on} onChange={() => setIds(on ? ids.filter((x) => x !== m.id) : [...ids, m.id])} />
                  <Avatar user={m} size="xs" tooltip={false} />
                  <span className="flex-1 truncate text-[13px]">{m.name}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim() || !shownHandle} onClick={save} data-testid="team-save">
            {team ? 'Save' : 'Create team'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

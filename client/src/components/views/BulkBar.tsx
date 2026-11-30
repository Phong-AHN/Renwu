import { Archive, Calendar, CircleDot, Copy, Flag, Merge, MoveRight, Tag as TagIcon, Trash2, Users, X } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import type { Task } from '../../lib/types';
import { customId } from '../../lib/utils';

/** Look a task up in whatever task lists are cached (for labels in the merge menu). */
const findTask = (id: string) => {
  for (const [, data] of queryClient.getQueriesData<Task[]>({ queryKey: ['tasks'] })) {
    const t = data?.find?.((x) => x.id === id);
    if (t) return t;
  }
  return undefined;
};
import { toast } from 'sonner';
import { taskActions, useWorkspace } from '../../lib/hooks';
import type { Location } from '../../lib/types';
import { Popover } from '../ui/Popover';
import { DatePicker } from '../ui/DatePicker';
import { AssigneeMenu, ListPicker, PriorityMenu, StatusMenu, TagMenu } from '../task/pickers';
import { confirmDialog } from '../ui/Modal';

function BarButton({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <button className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-white/85 hover:bg-white/10 hover:text-white">
      {icon}
      {label}
    </button>
  );
}

export function BulkBar({ ids, loc, clear }: { ids: string[]; loc: Location; clear: () => void }) {
  const wd = useWorkspace();
  if (!ids.length || !wd) return null;
  const run = async (action: 'update' | 'delete' | 'duplicate', data: Record<string, unknown> = {}, msg = 'Tasks updated') => {
    await taskActions.bulk(ids, action, data);
    toast.success(msg);
    if (action !== 'update') clear();
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center">
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-xl bg-[#1f1c2c] px-2 py-1.5 text-white shadow-2xl animate-pop">
        <span className="mr-1 flex items-center gap-2 border-r border-white/15 pr-3 pl-1 text-[13px] font-semibold">
          <span className="flex h-5 min-w-5 items-center justify-center rounded bg-primary px-1 text-xs">{ids.length}</span>
          selected
        </span>
        <Popover placement="top" render={({ close }) => <StatusMenu statuses={wd.statusesForLocation(loc)} onChange={(s) => (close(), run('update', { statusName: s.name }))} />}>
          <span>
            <BarButton icon={<CircleDot size={14} />} label="Status" />
          </span>
        </Popover>
        <Popover placement="top" render={({ close }) => <AssigneeMenu title="Add assignees" members={wd.members} value={[]} onChange={(v) => (close(), run('update', { addAssigneeIds: v }))} />}>
          <span>
            <BarButton icon={<Users size={14} />} label="Assignees" />
          </span>
        </Popover>
        <Popover placement="top" render={({ close }) => <DatePicker title="Due date" value={null} onChange={(v) => (close(), run('update', { dueDate: v }))} />}>
          <span>
            <BarButton icon={<Calendar size={14} />} label="Due date" />
          </span>
        </Popover>
        <Popover placement="top" render={({ close }) => <PriorityMenu value={null} onChange={(p) => (close(), run('update', { priority: p }))} />}>
          <span>
            <BarButton icon={<Flag size={14} />} label="Priority" />
          </span>
        </Popover>
        <Popover placement="top" render={({ close }) => <TagMenu value={[]} onChange={(tags) => (close(), run('update', { addTagIds: tags.map((t) => t.id) }))} />}>
          <span>
            <BarButton icon={<TagIcon size={14} />} label="Tags" />
          </span>
        </Popover>
        <Popover placement="top" render={({ close }) => <ListPicker title="Move to" onChange={(listId) => (close(), run('update', { listId }, 'Tasks moved'))} />}>
          <span>
            <BarButton icon={<MoveRight size={14} />} label="Move" />
          </span>
        </Popover>
        {ids.length > 1 && (
          <Popover
            placement="top"
            render={({ close }) => (
              <div className="menu w-[280px]">
                <div className="menu-label">Merge into…</div>
                {ids.map((id) => {
                  const t = findTask(id);
                  return (
                    <button
                      key={id}
                      className="menu-item"
                      onClick={async () => {
                        close();
                        try {
                          await api.post('/tasks/merge', { targetId: id, sourceIds: ids.filter((x) => x !== id) });
                          queryClient.invalidateQueries({ queryKey: ['tasks'] });
                          toast.success(`Merged ${ids.length} tasks`);
                          clear();
                        } catch (e) {
                          toast.error(errorMessage(e));
                        }
                      }}
                    >
                      <span className="flex-1 truncate">{t?.name ?? id}</span>
                      {t && <span className="font-mono text-[11px] text-fg-faint">{customId(wd.ws.prefix, t.seq)}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          >
            <span>
              <BarButton icon={<Merge size={14} />} label="Merge" />
            </span>
          </Popover>
        )}
        <span onClick={() => run('duplicate', {}, 'Tasks duplicated')}>
          <BarButton icon={<Copy size={14} />} label="Duplicate" />
        </span>
        <span onClick={() => run('update', { archived: true }, 'Tasks archived').then(clear)}>
          <BarButton icon={<Archive size={14} />} label="Archive" />
        </span>
        <span
          onClick={async () => {
            if (await confirmDialog({ title: `Delete ${ids.length} task${ids.length > 1 ? 's' : ''}?`, message: 'They move to the Trash, where you can restore them for 30 days.', confirmText: 'Delete', danger: true }))
              run('delete', {}, 'Moved to Trash');
          }}
        >
          <BarButton icon={<Trash2 size={14} />} label="Delete" />
        </span>
        <button onClick={clear} className="ml-1 flex h-8 w-8 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

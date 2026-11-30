import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText, Folder, List as ListIcon, LayoutGrid, RotateCcw, Trash2, CircleDot } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useWorkspace } from '../lib/hooks';
import type { TrashItem } from '../lib/types';
import { timeAgo } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { confirmDialog } from '../components/ui/Modal';

const ICON = {
  task: <CircleDot size={15} />,
  list: <ListIcon size={15} />,
  folder: <Folder size={15} />,
  space: <LayoutGrid size={15} />,
  doc: <FileText size={15} />,
};

export default function TrashPage() {
  const wd = useWorkspace();
  const isAdmin = wd?.role === 'owner' || wd?.role === 'admin';
  const { data, isLoading } = useQuery({
    queryKey: ['trash', wd?.ws.id],
    queryFn: () => api.get<TrashItem[]>(`/trash?workspaceId=${wd!.ws.id}`),
    enabled: !!wd,
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['trash'] });
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['docs'] });
  };
  const restore = async (it: TrashItem) => {
    try {
      await api.post(`/trash/${it.id}/restore`);
      toast.success(`“${it.name}” restored`);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (it: TrashItem) => {
    if (!(await confirmDialog({ title: `Delete “${it.name}” forever?`, message: 'This cannot be undone.', confirmText: 'Delete forever', danger: true }))) return;
    try {
      await api.del(`/trash/${it.id}`);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const empty = async () => {
    if (!(await confirmDialog({ title: 'Empty the Trash?', message: `${data?.length ?? 0} item(s) will be deleted forever. This cannot be undone.`, confirmText: 'Empty Trash', danger: true }))) return;
    try {
      await api.del(`/trash?workspaceId=${wd!.ws.id}`);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  if (!wd || isLoading) return <PageLoader />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[960px] px-8 py-8">
        <div className="mb-6 flex items-end gap-3">
          <div className="flex-1">
            <h1 className="text-[22px] font-bold">Trash</h1>
            <p className="text-[13px] text-fg-muted">
              Deleted items stay here for 30 days, then they’re removed for good.{!isAdmin && ' You see the items you deleted.'}
            </p>
          </div>
          {isAdmin && !!data?.length && (
            <button className="btn btn-secondary" onClick={empty}>
              <Trash2 size={14} /> Empty Trash
            </button>
          )}
        </div>
        {!data?.length ? (
          <EmptyState icon={<Trash2 size={28} />} title="Trash is empty" description="Deleted tasks, Lists, Folders, Spaces and Docs show up here." />
        ) : (
          <div className="card overflow-hidden">
            {data.map((it) => (
              <div key={it.id} className="group flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0 hover:bg-hover">
                <span className="text-fg-muted">{ICON[it.type]}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{it.name}</div>
                  <div className="truncate text-xs text-fg-faint">
                    <span className="capitalize">{it.type}</span>
                    {it.location && ` · ${it.location}`}
                    {it.tasks > 0 && it.type !== 'task' && ` · ${it.tasks} task${it.tasks === 1 ? '' : 's'}`}
                    {it.tasks > 1 && it.type === 'task' && ` · with ${it.tasks - 1} subtask${it.tasks === 2 ? '' : 's'}`}
                  </div>
                </div>
                {it.deletedBy && <Avatar user={it.deletedBy} size="xs" />}
                <span className="w-[120px] text-right text-xs text-fg-muted">
                  deleted {timeAgo(it.deletedAt)}
                  <span className="block text-fg-faint">gone in {Math.max(0, Math.ceil((new Date(it.expiresAt).getTime() - Date.now()) / 86400000))} days</span>
                </span>
                <button className="btn btn-secondary btn-sm" onClick={() => restore(it)}>
                  <RotateCcw size={13} /> Restore
                </button>
                <button className="icon-btn h-7 w-7" title="Delete forever" onClick={() => remove(it)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

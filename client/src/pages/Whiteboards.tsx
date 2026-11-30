import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MoreHorizontal, Pencil, Plus, Presentation, Trash2 } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useWorkspace } from '../lib/hooks';
import type { User } from '../lib/types';
import { timeAgo } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { MenuItem, Popover } from '../components/ui/Popover';
import { confirmDialog, promptDialog } from '../components/ui/Modal';

interface PreviewEl {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  x2?: number;
  y2?: number;
  points?: number[];
}
interface WhiteboardRow {
  id: string;
  name: string;
  spaceId: string | null;
  preview: PreviewEl[];
  creator: User | null;
  updatedAt: string;
}

/** Tiny read-only rendering of a board's elements for the hub cards. */
function Thumb({ els }: { els: PreviewEl[] }) {
  if (!els.length) return <Presentation size={34} className="text-primary/40" />;
  const minX = Math.min(...els.map((e) => Math.min(e.x, e.x2 ?? e.x)));
  const minY = Math.min(...els.map((e) => Math.min(e.y, e.y2 ?? e.y)));
  const maxX = Math.max(...els.map((e) => Math.max(e.x + e.w, e.x2 ?? e.x)));
  const maxY = Math.max(...els.map((e) => Math.max(e.y + e.h, e.y2 ?? e.y)));
  const pad = 20;
  return (
    <svg viewBox={`${minX - pad} ${minY - pad} ${maxX - minX + pad * 2 || 1} ${maxY - minY + pad * 2 || 1}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      {els.map((e, i) => {
        if (e.type === 'arrow') return <line key={i} x1={e.x} y1={e.y} x2={e.x2} y2={e.y2} stroke={e.color} strokeWidth={3} />;
        if (e.type === 'pen') {
          const d = (e.points ?? []).reduce((s, v, j) => s + (j % 2 === 0 ? `${j ? ' L' : 'M'}${v + e.x}` : ` ${v + e.y}`), '');
          return <path key={i} d={d} fill="none" stroke={e.color} strokeWidth={3} />;
        }
        if (e.type === 'ellipse') return <ellipse key={i} cx={e.x + e.w / 2} cy={e.y + e.h / 2} rx={e.w / 2} ry={e.h / 2} fill={`${e.color}33`} stroke={e.color} strokeWidth={3} />;
        if (e.type === 'diamond')
          return <polygon key={i} points={`${e.x + e.w / 2},${e.y} ${e.x + e.w},${e.y + e.h / 2} ${e.x + e.w / 2},${e.y + e.h} ${e.x},${e.y + e.h / 2}`} fill={`${e.color}33`} stroke={e.color} strokeWidth={3} />;
        if (e.type === 'text') return <rect key={i} x={e.x} y={e.y + e.h / 3} width={e.w * 0.7} height={e.h / 3} rx={4} fill={e.color} opacity={0.35} />;
        if (e.type === 'sticky') return <rect key={i} x={e.x} y={e.y} width={e.w} height={e.h} rx={6} fill={e.color} />;
        return <rect key={i} x={e.x} y={e.y} width={e.w} height={e.h} rx={8} fill={`${e.color}33`} stroke={e.color} strokeWidth={3} />;
      })}
    </svg>
  );
}

export async function createWhiteboard(workspaceId: string, navigate: (to: string) => void) {
  const name = await promptDialog({ title: 'New whiteboard', placeholder: 'e.g. Sprint retro', confirmText: 'Create' });
  if (!name) return;
  try {
    const w = await api.post<WhiteboardRow>('/whiteboards', { workspaceId, name });
    queryClient.invalidateQueries({ queryKey: ['whiteboards'] });
    navigate(`/whiteboards/${w.id}`);
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export default function WhiteboardsPage() {
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, isLoading } = useQuery({ queryKey: ['whiteboards', wd.ws.id], queryFn: () => api.get<WhiteboardRow[]>(`/whiteboards?workspaceId=${wd.ws.id}`) });
  const create = () => createWhiteboard(wd.ws.id, navigate);
  useEffect(() => {
    if (params.get('new')) {
      setParams({}, { replace: true });
      create();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rename = async (w: WhiteboardRow) => {
    const name = await promptDialog({ title: 'Rename whiteboard', defaultValue: w.name, confirmText: 'Save' });
    if (!name || name === w.name) return;
    await api.patch(`/whiteboards/${w.id}`, { name }).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['whiteboards'] });
  };
  const remove = async (w: WhiteboardRow) => {
    if (!(await confirmDialog({ title: `Delete “${w.name}”?`, message: 'The whiteboard is deleted for everyone.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/whiteboards/${w.id}`).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['whiteboards'] });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <Presentation size={18} className="text-fg-muted" />
        <h1 className="flex-1 text-[16px] font-semibold">Whiteboards</h1>
        <button className="btn btn-primary btn-sm" onClick={create}>
          <Plus size={14} /> New whiteboard
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <PageLoader />
        ) : !data?.length ? (
          <EmptyState
            icon={<Presentation />}
            title="No whiteboards yet"
            description="Brainstorm with sticky notes, shapes and arrows together in realtime — then turn ideas into tasks."
            action={
              <button className="btn btn-primary" onClick={create}>
                Create whiteboard
              </button>
            }
          />
        ) : (
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 p-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.map((w) => (
              <div key={w.id} data-board={w.name} onClick={() => navigate(`/whiteboards/${w.id}`)} className="card group cursor-pointer overflow-hidden transition-shadow hover:shadow-md">
                <div className="flex h-36 items-center justify-center bg-[radial-gradient(circle,var(--line)_1px,transparent_1px)] p-3 [background-size:14px_14px]">
                  <Thumb els={w.preview} />
                </div>
                <div className="flex items-center gap-3 border-t border-line p-4">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{w.name}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-fg-muted">
                      {w.creator && <Avatar user={w.creator} size="xs" />} {w.creator?.name} · {w.preview.length} items · {timeAgo(w.updatedAt)}
                    </div>
                  </div>
                  <span onClick={(e) => e.stopPropagation()}>
                    <Popover
                      placement="bottom-end"
                      render={({ close }) => (
                        <div className="menu w-[160px]">
                          <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), rename(w))}>
                            Rename
                          </MenuItem>
                          <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), remove(w))}>
                            Delete
                          </MenuItem>
                        </div>
                      )}
                    >
                      <button className="icon-btn opacity-0 group-hover:opacity-100" aria-label="Whiteboard menu">
                        <MoreHorizontal size={15} />
                      </button>
                    </Popover>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

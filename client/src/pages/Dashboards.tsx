import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LayoutDashboard, MoreHorizontal, Plus, Trash2, BarChart3, PieChart, LineChart } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useWorkspace } from '../lib/hooks';
import type { Dashboard } from '../lib/types';
import { timeAgo } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { MenuItem, Popover } from '../components/ui/Popover';
import { confirmDialog, promptDialog } from '../components/ui/Modal';

export default function DashboardsPage() {
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, isLoading } = useQuery({ queryKey: ['dashboards', wd.ws.id], queryFn: () => api.get<Dashboard[]>(`/dashboards?workspaceId=${wd.ws.id}`) });

  const create = async () => {
    const name = await promptDialog({ title: 'New Dashboard', placeholder: 'e.g. Team Overview', confirmText: 'Create' });
    if (!name) return;
    try {
      const d = await api.post<Dashboard>('/dashboards', { workspaceId: wd.ws.id, name });
      queryClient.invalidateQueries({ queryKey: ['dashboards'] });
      navigate(`/dashboards/${d.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  useEffect(() => {
    if (params.get('new')) {
      setParams({}, { replace: true });
      create();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <LayoutDashboard size={18} className="text-fg-muted" />
        <h1 className="flex-1 text-[16px] font-semibold">Dashboards</h1>
        <button className="btn btn-primary btn-sm" onClick={create}>
          <Plus size={14} /> New Dashboard
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <PageLoader />
        ) : !data?.length ? (
          <EmptyState icon={<LayoutDashboard />} title="No dashboards yet" description="Build reports with charts, task lists and metrics." action={<button className="btn btn-primary" onClick={create}>Create Dashboard</button>} />
        ) : (
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-4 p-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.map((d, i) => (
              <div key={d.id} onClick={() => navigate(`/dashboards/${d.id}`)} className="card group cursor-pointer overflow-hidden transition-shadow hover:shadow-md">
                <div className="flex h-28 items-end gap-2 bg-gradient-to-br from-primary-soft via-subtle to-subtle px-5 pb-4">
                  {[PieChart, BarChart3, LineChart].map((Icon, j) => (
                    <Icon key={j} size={28 + ((i + j) % 3) * 6} className="text-primary/60" />
                  ))}
                </div>
                <div className="flex items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{d.name}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-fg-muted">
                      <Avatar user={d.creator} size="xs" /> {d.creator.name} · {d._count?.widgets ?? 0} widgets · {timeAgo(d.updatedAt)}
                    </div>
                  </div>
                  <span onClick={(e) => e.stopPropagation()}>
                    <Popover
                      placement="bottom-end"
                      render={({ close }) => (
                        <div className="menu w-[160px]">
                          <MenuItem
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={async () => {
                              close();
                              if (await confirmDialog({ title: `Delete "${d.name}"?`, confirmText: 'Delete', danger: true })) {
                                await api.del(`/dashboards/${d.id}`);
                                queryClient.invalidateQueries({ queryKey: ['dashboards'] });
                              }
                            }}
                          >
                            Delete
                          </MenuItem>
                        </div>
                      )}
                    >
                      <button className="icon-btn opacity-0 group-hover:opacity-100">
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

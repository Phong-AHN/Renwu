import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createDoc, useDocs } from '../lib/docs';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText, Plus, Search, Trash2, MoreHorizontal, Star, LayoutTemplate } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useMe, useWorkspace } from '../lib/hooks';
import type { DocSummary } from '../lib/types';
import { cn, timeAgo } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader, SpaceIcon } from '../components/ui/misc';
import { MenuItem, Popover } from '../components/ui/Popover';
import { TemplateMenu } from '../components/library/Templates';
import { confirmDialog } from '../components/ui/Modal';

export default function DocsPage() {
  const wd = useWorkspace()!;
  const me = useMe();
  const navigate = useNavigate();
  const { data: docs, isLoading } = useDocs();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'mine' | 'favorites'>('all');

  const rows = useMemo(() => {
    let list = (docs ?? []).filter((d) => !d.parentId);
    if (tab === 'mine') list = list.filter((d) => d.creator.id === me.id);
    if (tab === 'favorites') list = list.filter((d) => wd.favorites.some((f) => f.type === 'doc' && f.entityId === d.id));
    if (q) list = (docs ?? []).filter((d) => d.title.toLowerCase().includes(q.toLowerCase()));
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [docs, tab, q, me.id, wd.favorites]);
  const pageCount = (id: string) => (docs ?? []).filter((d) => d.parentId === id).length;

  const newDoc = async () => {
    const d = await createDoc(wd.ws.id);
    if (d) navigate(`/docs/${d.id}`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <FileText size={18} className="text-fg-muted" />
        <h1 className="text-[16px] font-semibold">Docs</h1>
        <div className="ml-3 flex h-full items-center gap-1">
          {(['all', 'mine', 'favorites'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn('relative h-full px-2.5 text-[13px] capitalize', tab === t ? 'font-medium after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary' : 'text-fg-muted hover:text-fg')}
            >
              {t === 'mine' ? 'Created by me' : t}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <div className="relative">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-faint" />
          <input className="input h-8 w-[220px] pl-7" placeholder="Search docs…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Popover placement="bottom-end" render={() => <TemplateMenu type="doc" target={{}} />}>
          <button className="btn btn-secondary btn-sm">
            <LayoutTemplate size={14} /> From template
          </button>
        </Popover>
        <button className="btn btn-primary btn-sm" onClick={newDoc}>
          <Plus size={14} /> New Doc
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <PageLoader />
        ) : !rows.length ? (
          <EmptyState icon={<FileText />} title="No docs yet" description="Create wikis, meeting notes, specs and more." action={<button className="btn btn-primary" onClick={newDoc}><Plus size={14} /> New Doc</button>} />
        ) : (
          <div className="mx-auto max-w-[1100px] px-5 py-5">
            <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              {rows.slice(0, 4).map((d) => (
                <button key={d.id} onClick={() => navigate(`/docs/${d.id}`)} className="card group overflow-hidden text-left transition-shadow hover:shadow-md">
                  <div className="flex h-20 items-center justify-center bg-gradient-to-br from-primary-soft to-subtle text-3xl">{d.icon || '📄'}</div>
                  <div className="p-3">
                    <div className="truncate text-[13px] font-semibold">{d.title || 'Untitled'}</div>
                    <div className="mt-0.5 text-[11px] text-fg-faint">Updated {timeAgo(d.updatedAt)}</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="card overflow-hidden">
              <div className="grid h-9 grid-cols-[1fr_180px_140px_160px_40px] items-center border-b border-line bg-subtle px-4 text-[11px] font-semibold tracking-wide text-fg-faint uppercase">
                <span>Name</span>
                <span>Location</span>
                <span>Updated</span>
                <span>Created by</span>
                <span />
              </div>
              {rows.map((d) => (
                <div
                  key={d.id}
                  onClick={() => navigate(`/docs/${d.id}`)}
                  className="group grid h-11 cursor-pointer grid-cols-[1fr_180px_140px_160px_40px] items-center border-b border-line px-4 text-[13px] last:border-b-0 hover:bg-hover"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="text-base">{d.icon || '📄'}</span>
                    <span className="truncate font-medium">{d.title || 'Untitled'}</span>
                    {pageCount(d.id) > 0 && <span className="rounded bg-hover px-1.5 text-[10px] text-fg-muted">{pageCount(d.id)} pages</span>}
                    {wd.favorites.some((f) => f.type === 'doc' && f.entityId === d.id) && <Star size={12} className="fill-[#F8AE00] text-[#F8AE00]" />}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-fg-muted">
                    {d.space ? (
                      <>
                        <SpaceIcon name={d.space.name} color={d.space.color} size={16} />
                        <span className="truncate">{d.space.name}</span>
                      </>
                    ) : (
                      <span className="text-fg-faint">Workspace</span>
                    )}
                  </span>
                  <span className="text-fg-muted">{timeAgo(d.updatedAt)}</span>
                  <span className="flex items-center gap-2 text-fg-muted">
                    <Avatar user={d.creator} size="xs" /> <span className="truncate">{d.creator.name}</span>
                  </span>
                  <span onClick={(e) => e.stopPropagation()} className="opacity-0 group-hover:opacity-100 has-[[data-open]]:opacity-100">
                    <Popover
                      placement="bottom-end"
                      render={({ close }) => (
                        <div className="menu w-[160px]">
                          <MenuItem
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={async () => {
                              close();
                              if (await confirmDialog({ title: `Delete "${d.title}"?`, message: 'The doc and all its pages will be deleted.', confirmText: 'Delete', danger: true })) {
                                await api.del(`/docs/${d.id}`);
                                queryClient.invalidateQueries({ queryKey: ['docs'] });
                              }
                            }}
                          >
                            Delete
                          </MenuItem>
                        </div>
                      )}
                    >
                      <button className="icon-btn h-7 w-7">
                        <MoreHorizontal size={14} />
                      </button>
                    </Popover>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

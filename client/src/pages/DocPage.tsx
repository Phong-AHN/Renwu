import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronRight, FileText, Link2, MoreHorizontal, Plus, Star, Trash2, Check, Loader2, LayoutTemplate, Globe, History, MessageSquare } from 'lucide-react';
import { api, queryClient } from '../lib/api';
import { useWorkspace, useMe } from '../lib/hooks';
import type { Doc, DocSummary } from '../lib/types';
import { cn, copyToClipboard, fullDate, timeAgo } from '../lib/utils';
import { useUI } from '../store/ui';
import { RichEditor } from '../components/editor/RichEditor';
import { Avatar } from '../components/ui/Avatar';
import { MenuItem, Popover } from '../components/ui/Popover';
import { saveAsTemplate } from '../components/library/Templates';
import { DocComments, DocHistoryModal, PublicLinkPanel } from '../components/library/DocExtras';
import { PageLoader, SpaceIcon } from '../components/ui/misc';
import { confirmDialog } from '../components/ui/Modal';
import { createDoc, useDocs } from '../lib/docs';
import { CollabProvider } from '../lib/collab';

const ICONS = ['📄', '📘', '📗', '📕', '📝', '🚀', '🎨', '⚡', '✅', '💡', '📊', '🧰', '🗂️', '🎯', '📣', '🔒'];

export default function DocPage() {
  const { id } = useParams();
  const wd = useWorkspace()!;
  const navigate = useNavigate();
  const pushRecent = useUI((s) => s.pushRecent);
  const { data: docs } = useDocs();
  const { data: doc, isLoading } = useQuery({ queryKey: ['doc', id], queryFn: () => api.get<Doc>(`/docs/${id}`), enabled: !!id });
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [history, setHistory] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastContent = useRef<string>('');
  const me = useMe();
  // Realtime co-editing session for this Doc (recreated when the server resets the shared state).
  const [live, setLive] = useState<{ provider: CollabProvider; init: boolean; gen: number } | null>(null);
  const [peers, setPeers] = useState<ReturnType<CollabProvider['peers']>>([]);
  const [gen, setGen] = useState(0);
  useEffect(() => {
    if (!id) return;
    const provider = new CollabProvider('doc', id);
    provider.awareness.setLocalStateField('user', { name: me.name, color: me.color, id: me.id });
    // Awareness fires while the editor is being created — update presence after that render.
    const onPeers = () => setTimeout(() => setPeers(provider.peers()), 0);
    provider.awareness.on('change', onPeers);
    provider.onSynced = async (init) => {
      // Seed from the freshest saved HTML.
      if (init) await queryClient.refetchQueries({ queryKey: ['doc', id] });
      setLive({ provider, init, gen });
      onPeers();
    };
    provider.onReset = () => {
      // Unmount the editor first, then start a fresh session.
      setLive(null);
      queryClient.invalidateQueries({ queryKey: ['doc', id] });
      setTimeout(() => setGen((g) => g + 1), 0);
    };
    return () => {
      provider.awareness.off('change', onPeers);
      setLive(null);
      setPeers([]);
      // Destroy after React has removed the editor that is bound to this Y.Doc.
      setTimeout(() => provider.destroy(), 0);
    };
  }, [id, gen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (doc) {
      setTitle(doc.title);
      lastContent.current = doc.content;
      pushRecent({ type: 'doc', id: doc.id, name: doc.title || 'Untitled' });
    }
  }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (doc && document.activeElement?.tagName !== 'TEXTAREA') setTitle(doc.title);
  }, [doc?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  const root = useMemo(() => {
    if (!doc || !docs) return null;
    let cur: DocSummary | undefined = docs.find((d) => d.id === doc.id);
    while (cur?.parentId) cur = docs.find((d) => d.id === cur!.parentId);
    return cur ?? null;
  }, [doc, docs]);

  const save = async (patch: Partial<Doc>) => {
    setSaving('saving');
    try {
      // Content saved by a live editor must not reset the shared state on the server.
      await api.patch(`/docs/${id}`, patch, 'content' in patch ? { 'x-renwu-collab': '1' } : undefined);
      queryClient.setQueryData<Doc>(['doc', id], (old) => (old ? { ...old, ...patch, updatedAt: new Date().toISOString() } : old));
      queryClient.invalidateQueries({ queryKey: ['docs'] });
      setSaving('saved');
    } catch {
      setSaving('idle');
      toast.error('Could not save — check your connection');
    }
  };
  const queueContent = (html: string) => {
    clearTimeout(timer.current);
    setSaving('saving');
    timer.current = setTimeout(() => {
      if (html !== lastContent.current) {
        lastContent.current = html;
        save({ content: html });
      } else setSaving('saved');
    }, 700);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  if (isLoading || !doc) return <PageLoader />;
  const isFav = wd.favorites.some((f) => f.type === 'doc' && f.entityId === doc.id);
  const toggleFav = async () => {
    const fav = wd.favorites.find((f) => f.type === 'doc' && f.entityId === doc.id);
    await (fav ? api.del(`/favorites/${fav.id}`) : api.post('/favorites', { workspaceId: wd.ws.id, type: 'doc', entityId: doc.id }));
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  };
  const addPage = async (parentId: string) => {
    const d = await createDoc(wd.ws.id, { parentId, spaceId: doc.spaceId ?? undefined });
    if (d) navigate(`/docs/${d.id}`);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete "${doc.title || 'Untitled'}"?`, message: 'This page and its sub-pages will be deleted.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/docs/${doc.id}`);
    queryClient.invalidateQueries({ queryKey: ['docs'] });
    navigate(doc.parentId ? `/docs/${doc.parentId}` : '/docs');
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Page tree */}
      <aside className="hidden w-[250px] shrink-0 flex-col border-r border-line bg-subtle md:flex">
        <div className="flex h-12 items-center gap-2 border-b border-line px-3">
          <Link to="/docs" className="text-[13px] text-fg-muted hover:text-fg">
            Docs
          </Link>
          <ChevronRight size={13} className="text-fg-faint" />
          <span className="truncate text-[13px] font-semibold">{root?.title || 'Untitled'}</span>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {root && docs && <PageNode doc={root} docs={docs} activeId={doc.id} depth={0} onAdd={addPage} />}
          <button onClick={() => root && addPage(root.id)} className="mt-1 flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-fg-muted hover:bg-hover hover:text-fg">
            <Plus size={14} /> Add page
          </button>
        </div>
      </aside>

      {/* Editor */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-5">
          <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-fg-muted">
            {doc.space ? (
              <Link to={`/s/${doc.space.id}`} className="flex items-center gap-1.5 hover:text-fg">
                <SpaceIcon name={doc.space.name} color={doc.space.color} size={16} /> {doc.space.name}
              </Link>
            ) : (
              <span>Workspace</span>
            )}
            {doc.parent && (
              <>
                <ChevronRight size={13} className="text-fg-faint" />
                <Link to={`/docs/${doc.parent.id}`} className="truncate hover:text-fg">
                  {doc.parent.title}
                </Link>
              </>
            )}
            <ChevronRight size={13} className="text-fg-faint" />
            <span className="truncate font-medium text-fg">{doc.title || 'Untitled'}</span>
          </div>
          <div className="flex-1" />
          <span className="flex items-center gap-1 text-xs text-fg-faint">
            {saving === 'saving' ? (
              <>
                <Loader2 size={12} className="animate-spin" /> Saving…
              </>
            ) : saving === 'saved' ? (
              <>
                <Check size={12} /> Saved
              </>
            ) : (
              `Edited ${timeAgo(doc.updatedAt)}`
            )}
          </span>
          {peers.length > 1 && (
            <div className="flex -space-x-1.5" title={`${peers.length} people editing`}>
              {peers.slice(0, 5).map((p) => (
                <span key={p.clientId} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-app text-[10px] font-bold text-white" style={{ background: p.color ?? '#7B68EE' }} title={p.name}>
                  {(p.name ?? '?').slice(0, 1).toUpperCase()}
                </span>
              ))}
            </div>
          )}
          <Popover placement="bottom-end" render={() => <PublicLinkPanel kind="docs" id={doc.id} token={doc.publicToken} />}>
            <button className="btn btn-ghost btn-sm" title="Share">
              <Globe size={14} className={doc.publicToken ? 'text-[#00B884]' : ''} /> Share
            </button>
          </Popover>
          <button className="icon-btn" title="Version history" onClick={() => setHistory(true)}>
            <History size={15} />
          </button>
          <button className={cn('icon-btn', showComments && 'bg-active text-primary')} title="Comments" onClick={() => setShowComments(!showComments)}>
            <MessageSquare size={15} />
          </button>
          <button className="icon-btn" onClick={toggleFav}>
            <Star size={15} className={cn(isFav && 'fill-[#F8AE00] text-[#F8AE00]')} />
          </button>
          <Popover
            placement="bottom-end"
            render={({ close }) => (
              <div className="menu w-[220px]">
                <MenuItem icon={<Link2 size={14} />} onClick={() => (close(), copyToClipboard(location.href), toast.success('Link copied'))}>
                  Copy link
                </MenuItem>
                <MenuItem icon={<LayoutTemplate size={14} />} onClick={() => (close(), saveAsTemplate('doc', doc.id, doc.title || 'Untitled'))}>
                  Save as template
                </MenuItem>
                <MenuItem icon={<Plus size={14} />} onClick={() => (close(), addPage(doc.id))}>
                  Add sub-page
                </MenuItem>
                <div className="menu-label">Move to Space</div>
                <MenuItem onClick={() => (close(), save({ spaceId: null } as any).then(() => queryClient.invalidateQueries({ queryKey: ['doc', id] })))}>Workspace (no Space)</MenuItem>
                {wd.spaces.map((s) => (
                  <MenuItem key={s.id} icon={<SpaceIcon name={s.name} color={s.color} size={14} />} onClick={() => (close(), save({ spaceId: s.id } as any).then(() => queryClient.invalidateQueries({ queryKey: ['doc', id] })))}>
                    {s.name}
                  </MenuItem>
                ))}
                <div className="menu-sep" />
                <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), remove())}>
                  Delete
                </MenuItem>
              </div>
            )}
          >
            <button className="icon-btn">
              <MoreHorizontal size={16} />
            </button>
          </Popover>
        </div>
        {history && <DocHistoryModal docId={doc.id} onClose={() => setHistory(false)} />}
        <div className="flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[820px] px-10 pt-12 pb-32">
            <Popover
              render={({ close }) => (
                <div className="menu grid w-[260px] grid-cols-8 gap-1 p-2">
                  {ICONS.map((ic) => (
                    <button key={ic} className="flex h-8 w-8 items-center justify-center rounded-md text-lg hover:bg-hover" onClick={() => (close(), save({ icon: ic }), queryClient.invalidateQueries({ queryKey: ['docs'] }))}>
                      {ic}
                    </button>
                  ))}
                </div>
              )}
            >
              <button className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl text-[40px] hover:bg-hover">{doc.icon || '📄'}</button>
            </Popover>
            <textarea
              rows={1}
              autoFocus={!doc.title}
              value={title}
              placeholder="Untitled"
              onChange={(e) => {
                setTitle(e.target.value.replace(/\n/g, ''));
                e.target.style.height = 'auto';
                e.target.style.height = `${e.target.scrollHeight}px`;
              }}
              onBlur={() => title.trim() !== doc.title && save({ title: title.trim() })}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
              className="w-full resize-none overflow-hidden bg-transparent text-[36px] leading-tight font-bold tracking-tight outline-none placeholder:text-fg-faint"
            />
            <div className="mt-3 mb-8 flex items-center gap-2 text-xs text-fg-faint">
              <Avatar user={doc.creator} size="xs" />
              <span>{doc.creator.name}</span>
              <span>·</span>
              <span title={fullDate(doc.updatedAt)}>Last updated {timeAgo(doc.updatedAt)}</span>
            </div>
            {live ? (
              <RichEditor
                key={`${doc.id}:${live.gen}`}
                value=""
                collab={{ provider: live.provider, user: { name: me.name, color: me.color }, seed: live.init ? doc.content : undefined }}
                onChange={queueContent}
                placeholder="Start writing, or type '/' for blocks…"
                className="min-h-[300px] text-[15px]"
              />
            ) : (
              <div className="min-h-[300px] text-[13px] text-fg-faint">Connecting…</div>
            )}
          </div>
        </div>
        {showComments && <DocComments docId={doc.id} onClose={() => setShowComments(false)} />}
        </div>
      </div>
    </div>
  );
}

function PageNode({ doc, docs, activeId, depth, onAdd }: { doc: DocSummary; docs: DocSummary[]; activeId: string; depth: number; onAdd: (parentId: string) => void }) {
  const kids = docs.filter((d) => d.parentId === doc.id);
  const [open, setOpen] = useState(true);
  return (
    <div>
      <div className={cn('group flex h-8 items-center gap-1 rounded-md pr-1 text-[13px]', doc.id === activeId ? 'bg-active font-medium text-primary' : 'hover:bg-hover')} style={{ paddingLeft: 4 + depth * 14 }}>
        <button onClick={() => setOpen(!open)} className={cn('flex h-5 w-4 items-center justify-center text-fg-faint', !kids.length && 'invisible')}>
          <ChevronRight size={12} className={cn('transition-transform', open && 'rotate-90')} />
        </button>
        <Link to={`/docs/${doc.id}`} className="flex min-w-0 flex-1 items-center gap-1.5">
          <span>{doc.icon || <FileText size={13} />}</span>
          <span className="truncate">{doc.title || 'Untitled'}</span>
        </Link>
        <button className="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => onAdd(doc.id)} title="Add sub-page">
          <Plus size={13} />
        </button>
      </div>
      {open && kids.map((k) => <PageNode key={k.id} doc={k} docs={docs} activeId={activeId} depth={depth + 1} onAdd={onAdd} />)}
    </div>
  );
}

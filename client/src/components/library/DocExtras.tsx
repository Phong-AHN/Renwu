import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Globe, History, MessageSquare, RotateCcw, Send, X } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import type { Member } from '../../lib/types';
import { cn, copyToClipboard, fullDate, timeAgo } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';
import { Modal, ModalHeader, confirmDialog } from '../ui/Modal';
import { RichEditor, RichView } from '../editor/RichEditor';

/* ----------------------------- Public link ----------------------------- */

/** Popover body: turn a read-only public link on/off for a Doc or task. */
const PUBLIC_PATH = { docs: 'doc', tasks: 'task', views: 'view' } as const;
const PUBLIC_WHAT = { docs: 'Doc (with its pages)', tasks: 'task', views: 'view — task names, statuses, dates, priority, tags and assignees; no descriptions or comments' } as const;

export function PublicLinkPanel({ kind, id, token }: { kind: 'docs' | 'tasks' | 'views'; id: string; token: string | null | undefined }) {
  const [value, setValue] = useState(token ?? null);
  const [busy, setBusy] = useState(false);
  const url = value ? `${location.origin}/p/${PUBLIC_PATH[kind]}/${value}` : '';
  const set = async (enabled: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<{ publicToken: string | null }>(`/${kind}/${id}/share`, { enabled });
      setValue(res.publicToken);
      queryClient.invalidateQueries({ queryKey: kind === 'views' ? ['views'] : [kind === 'docs' ? 'doc' : 'task', id] });
      if (res.publicToken) {
        copyToClipboard(`${location.origin}/p/${PUBLIC_PATH[kind]}/${res.publicToken}`);
        toast.success('Public link created and copied');
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="menu w-[340px] space-y-3 p-3">
      <div className="flex items-start gap-2.5">
        <Globe size={16} className={cn('mt-0.5', value ? 'text-[#00B884]' : 'text-fg-muted')} />
        <div className="flex-1">
          <div className="text-[13px] font-semibold">Share publicly</div>
          <div className="text-xs text-fg-muted">Anyone with the link can see this {PUBLIC_WHAT[kind]} — no account needed. Read-only.</div>
        </div>
        <button
          disabled={busy}
          onClick={() => set(!value)}
          className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors', value ? 'bg-[#00B884]' : 'bg-line-strong')}
        >
          <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', value ? 'left-[18px]' : 'left-0.5')} />
        </button>
      </div>
      {value && (
        <div className="flex gap-1.5">
          <input readOnly className="input h-8 flex-1 font-mono text-xs" value={url} onFocus={(e) => e.target.select()} />
          <button className="btn btn-secondary btn-sm" onClick={() => (copyToClipboard(url), toast.success('Link copied'))}>
            <Copy size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Version history ----------------------------- */

interface Version {
  id: string;
  title: string;
  createdAt: string;
  words: number;
  user: Member | null;
}

export function DocHistoryModal({ docId, onClose }: { docId: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['doc-versions', docId], queryFn: () => api.get<Version[]>(`/docs/${docId}/versions`) });
  const [sel, setSel] = useState<string | null>(null);
  const active = sel ?? data?.[0]?.id ?? null;
  const { data: version } = useQuery({
    queryKey: ['doc-version', active],
    queryFn: () => api.get<{ title: string; content: string }>(`/docs/${docId}/versions/${active}`),
    enabled: !!active,
  });
  const restore = async () => {
    if (!active || !(await confirmDialog({ title: 'Restore this version?', message: 'The current content is saved as a version first, so you can switch back.', confirmText: 'Restore' }))) return;
    try {
      await api.post(`/docs/${docId}/versions/${active}/restore`);
      queryClient.invalidateQueries({ queryKey: ['doc', docId] });
      queryClient.invalidateQueries({ queryKey: ['docs'] });
      toast.success('Version restored');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Modal open onClose={onClose} width={980}>
      <ModalHeader title="Version history" onClose={onClose} />
      <div className="flex h-[70vh] min-h-0">
        <div className="w-[260px] shrink-0 overflow-y-auto border-r border-line p-2">
          {!data?.length && <div className="p-4 text-center text-xs text-fg-faint">No earlier versions yet. Versions are saved as you edit (at most every 10 minutes).</div>}
          {data?.map((v) => (
            <button key={v.id} onClick={() => setSel(v.id)} className={cn('mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left', active === v.id ? 'bg-active' : 'hover:bg-hover')}>
              {v.user ? <Avatar user={v.user} size="xs" /> : <History size={14} className="text-fg-faint" />}
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium" title={fullDate(v.createdAt)}>
                  {timeAgo(v.createdAt)}
                </span>
                <span className="block truncate text-[11px] text-fg-faint">
                  {v.user?.name ?? 'Someone'} · {v.words} words
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto px-10 py-8">
          {version ? (
            <>
              <h1 className="mb-6 text-[28px] font-bold">{version.title || 'Untitled'}</h1>
              <RichView html={version.content} className="text-[15px]" />
            </>
          ) : (
            <div className="text-center text-xs text-fg-faint">Select a version</div>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
        <button className="btn btn-primary" disabled={!active} onClick={restore}>
          <RotateCcw size={14} /> Restore this version
        </button>
      </div>
    </Modal>
  );
}

/* ----------------------------- Comments ----------------------------- */

interface DocComment {
  id: string;
  body: string;
  parentId: string | null;
  createdAt: string;
  user: Member;
}

export function DocComments({ docId, onClose }: { docId: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['doc-comments', docId], queryFn: () => api.get<DocComment[]>(`/docs/${docId}/comments`) });
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const send = async (html = draft) => {
    if (!html.replace(/<[^>]+>/g, '').trim()) return;
    try {
      await api.post(`/docs/${docId}/comments`, { body: html, parentId: replyTo });
      setDraft('');
      setReplyTo(null);
      setKey((k) => k + 1);
      queryClient.invalidateQueries({ queryKey: ['doc-comments', docId] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const roots = (data ?? []).filter((c) => !c.parentId);
  const replies = (id: string) => (data ?? []).filter((c) => c.parentId === id);
  const Item = ({ c }: { c: DocComment }) => (
    <div className="flex gap-2">
      <Avatar user={c.user} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="text-xs">
          <b>{c.user.name}</b> <span className="text-fg-faint">{timeAgo(c.createdAt)}</span>
        </div>
        <RichView html={c.body} className="text-[13px]" />
      </div>
    </div>
  );
  return (
    <div className="flex h-full w-[340px] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex h-12 items-center gap-2 border-b border-line px-4">
        <MessageSquare size={15} className="text-fg-muted" />
        <span className="flex-1 text-[13px] font-semibold">Comments</span>
        <button className="icon-btn h-7 w-7" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {!roots.length && <div className="pt-8 text-center text-xs text-fg-faint">No comments yet. Start the discussion below.</div>}
        {roots.map((c) => (
          <div key={c.id} className="space-y-2 rounded-lg border border-line p-3">
            <Item c={c} />
            {replies(c.id).map((r) => (
              <div key={r.id} className="ml-6">
                <Item c={r} />
              </div>
            ))}
            <button className="ml-8 text-xs text-primary hover:underline" onClick={() => setReplyTo(c.id)}>
              Reply
            </button>
          </div>
        ))}
      </div>
      <div className="border-t border-line p-3">
        {replyTo && (
          <div className="mb-1 flex items-center gap-1 text-xs text-fg-muted">
            Replying in thread
            <button className="text-fg-faint hover:text-fg" onClick={() => setReplyTo(null)}>
              <X size={11} />
            </button>
          </div>
        )}
        <div className="rounded-lg border border-line px-2 py-1.5 focus-within:border-primary">
          <RichEditor key={key} value="" onChange={setDraft} onSubmit={send} slash={false} compact placeholder="Comment… @ to mention, Ctrl+Enter to send" className="max-h-[160px] min-h-[40px] overflow-y-auto text-[13px]" />
          <div className="flex justify-end">
            <button className="btn btn-primary btn-sm" onClick={() => send()}>
              <Send size={12} /> Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

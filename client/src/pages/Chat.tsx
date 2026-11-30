import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { toast } from 'sonner';
import { format, isSameDay, isToday, isYesterday } from 'date-fns';
import { CheckSquare, File as FileIcon, Hash, Lock, MessageCircle, MessagesSquare, MoreHorizontal, Paperclip, Pencil, Plus, Send, SmilePlus, Trash2, X, ChevronLeft } from 'lucide-react';
import { api, errorMessage, getSocket, onSocket, queryClient } from '../lib/api';
import { useMe, useWorkspace } from '../lib/hooks';
import type { Channel, ChatAttachment, Message } from '../lib/types';
import { cn, formatBytes, timeAgo } from '../lib/utils';
import { useUI } from '../store/ui';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { MenuItem, Popover, Tooltip } from '../components/ui/Popover';
import { Modal, ModalHeader, confirmDialog, promptDialog } from '../components/ui/Modal';
import { RichEditor, RichView } from '../components/editor/RichEditor';
import { AssigneeMenu } from '../components/task/pickers';
import { uploadFile } from '../components/editor/media';
import { useIsMobile } from '../lib/useMediaQuery';

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🚀', '👀', '🙏', '✅'];

function dayLabel(d: Date) {
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  return format(d, 'EEEE, MMMM d');
}

/** Display name of a channel: the other person for DMs. */
function useChannelLabel() {
  const me = useMe();
  return (c: Channel) => {
    if (c.type !== 'dm') return c.name;
    const other = c.members?.find((m) => m.id !== me.id) ?? c.members?.[0];
    return other?.name ?? 'Direct message';
  };
}

export default function ChatPage() {
  const wd = useWorkspace()!;
  const me = useMe();
  const { channelId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const label = useChannelLabel();
  const isMobile = useIsMobile();
  const { data: channels, isLoading } = useQuery({ queryKey: ['channels', wd.ws.id], queryFn: () => api.get<Channel[]>(`/chat/channels?workspaceId=${wd.ws.id}`) });
  const channel = channels?.find((c) => c.id === channelId) ?? channels?.find((c) => c.type === 'channel') ?? channels?.[0];
  const { data: messages } = useQuery({
    queryKey: ['messages', channel?.id],
    queryFn: () => api.get<Message[]>(`/chat/channels/${channel!.id}/messages`),
    enabled: !!channel,
  });
  const [threadId, setThreadId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (params.get('new')) {
      setParams({}, { replace: true });
      setCreating(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setThreadId(null);
  }, [channel?.id]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages?.length, channel?.id]);
  // Opening a conversation marks it read.
  useEffect(() => {
    if (!channel) return;
    api.post(`/chat/channels/${channel.id}/read`).then(() => queryClient.setQueryData<Channel[]>(['channels', wd.ws.id], (old) => old?.map((c) => (c.id === channel.id ? { ...c, unread: 0 } : c))));
  }, [channel?.id, messages?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () =>
      onSocket('chat:typing', (p: { userId: string; channelId: string }) => {
        if (p.channelId !== channel?.id) return;
        setTyping((t) => ({ ...t, [p.userId]: Date.now() }));
      }),
    [channel?.id],
  );
  useEffect(() => {
    const t = setInterval(() => setTyping((x) => Object.fromEntries(Object.entries(x).filter(([, at]) => Date.now() - at < 3500))), 1000);
    return () => clearInterval(t);
  }, []);
  const typers = Object.keys(typing)
    .map((u) => wd.memberMap.get(u)?.name.split(' ')[0])
    .filter(Boolean);

  const openDm = async (userId: string) => {
    try {
      const c = await api.post<Channel>('/chat/dm', { workspaceId: wd.ws.id, userId });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      navigate(`/chat/${c.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const grouped = useMemo(() => {
    const out: { day: string; items: { m: Message; compact: boolean }[] }[] = [];
    let prev: Message | null = null;
    for (const m of messages ?? []) {
      const d = new Date(m.createdAt);
      const lbl = dayLabel(d);
      if (!out.length || out[out.length - 1].day !== lbl) out.push({ day: lbl, items: [] });
      const compact = !!prev && prev.userId === m.userId && isSameDay(new Date(prev.createdAt), d) && d.getTime() - new Date(prev.createdAt).getTime() < 5 * 60 * 1000 && !prev.replyCount;
      out[out.length - 1].items.push({ m, compact });
      prev = m;
    }
    return out;
  }, [messages]);

  if (isLoading) return <PageLoader />;
  const rooms = channels?.filter((c) => c.type !== 'dm') ?? [];
  const dms = channels?.filter((c) => c.type === 'dm') ?? [];
  const ChannelIcon = ({ c, size = 14 }: { c: Channel; size?: number }) =>
    c.type === 'dm' ? (
      <Avatar user={c.members?.find((m) => m.id !== me.id) ?? me} size="xs" tooltip={false} />
    ) : c.type === 'private' ? (
      <Lock size={size} />
    ) : (
      <Hash size={size} />
    );

  return (
    <div className="flex h-full min-h-0">
      {creating && <NewChannelModal onClose={() => setCreating(false)} onCreated={(id) => navigate(`/chat/${id}`)} />}
      <aside className={cn('flex shrink-0 flex-col border-r border-line bg-subtle', isMobile ? (channelId ? 'hidden' : 'w-full') : 'w-[240px]')}>
        <div className="flex h-12 items-center gap-2 border-b border-line px-3">
          <MessageCircle size={17} className="text-fg-muted" />
          <h1 className="flex-1 text-[15px] font-semibold">Chat</h1>
          <Tooltip content="New channel">
            <button className="icon-btn" onClick={() => setCreating(true)}>
              <Plus size={15} />
            </button>
          </Tooltip>
        </div>
        <div className="flex-1 space-y-px overflow-y-auto p-2">
          <div className="menu-label">Channels</div>
          {rooms.map((c) => (
            <ChannelRow key={c.id} c={c} active={c.id === channel?.id} label={label(c)} icon={<ChannelIcon c={c} />} onClick={() => navigate(`/chat/${c.id}`)} />
          ))}
          <div className="menu-label mt-3 flex items-center pr-1">
            <span className="flex-1">Direct messages</span>
            <Popover
              placement="right-start"
              render={({ close }) => (
                <AssigneeMenu single title="Message someone" members={wd.members.filter((m) => m.id !== me.id && m.role !== 'guest')} value={[]} onChange={(ids) => (close(), ids[0] && openDm(ids[0]))} />
              )}
            >
              <button className="icon-btn h-5 w-5" title="New message">
                <Plus size={12} />
              </button>
            </Popover>
          </div>
          {dms.map((c) => (
            <ChannelRow key={c.id} c={c} active={c.id === channel?.id} label={label(c)} icon={<ChannelIcon c={c} />} onClick={() => navigate(`/chat/${c.id}`)} />
          ))}
          {!dms.length && <div className="px-2 py-1 text-xs text-fg-faint">Start a private conversation with the + button.</div>}
        </div>
      </aside>

      {isMobile && !channelId ? null : channel ? (
        <div className="flex min-w-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 md:px-5">
              {isMobile && (
                <button className="icon-btn" onClick={() => navigate('/chat')} aria-label="Back">
                  <ChevronLeft size={18} />
                </button>
              )}
              <span className="text-fg-muted">
                <ChannelIcon c={channel} size={17} />
              </span>
              <h2 className="text-[15px] font-semibold">{label(channel)}</h2>
              {channel.type === 'private' && <span className="rounded bg-hover px-1.5 py-px text-[11px] text-fg-muted">{channel.members?.length ?? 0} members</span>}
              {channel.description && <span className="truncate border-l border-line pl-3 text-[13px] text-fg-muted">{channel.description}</span>}
              <div className="flex-1" />
              {channel.type !== 'dm' && <ChannelMenu channel={channel} />}
            </div>
            <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {!messages?.length && (
                <div className="py-16 text-center">
                  <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                    <ChannelIcon c={channel} size={26} />
                  </div>
                  <p className="text-[16px] font-semibold">{channel.type === 'dm' ? `This is the start of your conversation with ${label(channel)}` : `Welcome to #${channel.name}`}</p>
                  <p className="text-[13px] text-fg-muted">{channel.type === 'dm' ? 'Only the two of you can see these messages.' : 'This is the very beginning of the channel.'}</p>
                </div>
              )}
              {grouped.map((g) => (
                <div key={g.day}>
                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-line" />
                    <span className="rounded-full border border-line px-3 py-0.5 text-[11px] font-medium text-fg-muted">{g.day}</span>
                    <div className="h-px flex-1 bg-line" />
                  </div>
                  {g.items.map(({ m, compact }) => (
                    <MessageItem key={m.id} m={m} compact={compact} channelId={channel.id} onThread={() => setThreadId(m.id)} />
                  ))}
                </div>
              ))}
            </div>
            <div className="shrink-0 px-5 pb-4">
              <div className="h-5 text-[11px] text-fg-faint">{typers.length > 0 && `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`}</div>
              <Composer key={channel.id} channelId={channel.id} placeholder={channel.type === 'dm' ? `Message ${label(channel)}` : `Message #${channel.name} — use @ to mention`} />
            </div>
          </div>
          {threadId && !isMobile && <ThreadPanel rootId={threadId} channelId={channel.id} onClose={() => setThreadId(null)} />}
        </div>
      ) : (
        <div className="flex-1">
          <EmptyState icon={<Hash />} title="No channels yet" action={<button className="btn btn-primary" onClick={() => setCreating(true)}>Create channel</button>} />
        </div>
      )}
    </div>
  );
}

function ChannelRow({ c, active, label, icon, onClick }: { c: Channel; active: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]', active ? 'bg-active font-medium text-primary' : c.unread ? 'font-semibold text-fg hover:bg-hover' : 'text-fg-muted hover:bg-hover hover:text-fg')}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {c.unread ? (
        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-white">{c.unread > 99 ? '99+' : c.unread}</span>
      ) : (
        c.messages[0] && <span className="text-[10px] text-fg-faint">{timeAgo(c.messages[0].createdAt).replace(' ago', '')}</span>
      )}
    </button>
  );
}

function ChannelMenu({ channel }: { channel: Channel }) {
  const navigate = useNavigate();
  const wd = useWorkspace()!;
  return (
    <Popover
      placement="bottom-end"
      render={({ close }) => (
        <div className="menu w-[200px]">
          <MenuItem
            icon={<Pencil size={14} />}
            onClick={async () => {
              close();
              const d = await promptDialog({ title: 'Channel description', defaultValue: channel.description });
              if (d !== null) api.patch(`/chat/channels/${channel.id}`, { description: d }).then(() => queryClient.invalidateQueries({ queryKey: ['channels'] }));
            }}
          >
            Edit description
          </MenuItem>
          {channel.type === 'private' && (
            <Popover
              placement="left-start"
              render={() => (
                <AssigneeMenu
                  title="Members"
                  members={wd.members}
                  value={(channel.members ?? []).map((m) => m.id)}
                  onChange={(ids) => api.patch(`/chat/channels/${channel.id}`, { memberIds: ids }).then(() => queryClient.invalidateQueries({ queryKey: ['channels'] }))}
                />
              )}
            >
              <button className="menu-item">
                <Lock size={14} className="text-fg-muted" /> <span className="flex-1">Members</span>
              </button>
            </Popover>
          )}
          <MenuItem
            danger
            icon={<Trash2 size={14} />}
            onClick={async () => {
              close();
              if (await confirmDialog({ title: `Delete #${channel.name}?`, message: 'All messages will be lost.', confirmText: 'Delete', danger: true })) {
                try {
                  await api.del(`/chat/channels/${channel.id}`);
                  queryClient.invalidateQueries({ queryKey: ['channels'] });
                  navigate('/chat');
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }
            }}
          >
            Delete channel
          </MenuItem>
        </div>
      )}
    >
      <button className="icon-btn">
        <MoreHorizontal size={16} />
      </button>
    </Popover>
  );
}

function NewChannelModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const wd = useWorkspace()!;
  const me = useMe();
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  const create = async () => {
    try {
      const c = await api.post<Channel>('/chat/channels', { workspaceId: wd.ws.id, name, private: isPrivate, memberIds: members });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      onCreated(c.id);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Modal open onClose={onClose} width={440}>
      <ModalHeader title="Create a channel" onClose={onClose} />
      <div className="space-y-3 p-5">
        <input className="input" autoFocus placeholder="e.g. design-team" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} />
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="accent-[#7b68ee]" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
          <Lock size={13} className="text-fg-muted" /> Private — only invited people can see it
        </label>
        {isPrivate && (
          <Popover render={() => <AssigneeMenu title="Invite" members={wd.members.filter((m) => m.id !== me.id)} value={members} onChange={setMembers} />}>
            <button className="btn btn-secondary btn-sm">
              <Plus size={13} /> {members.length ? `${members.length} people invited` : 'Invite people'}
            </button>
          </Popover>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!name.trim()} onClick={create}>
          Create
        </button>
      </div>
    </Modal>
  );
}

function Attachments({ files }: { files: ChatAttachment[] }) {
  if (!files?.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {files.map((f) =>
        f.mimeType.startsWith('image/') ? (
          <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line">
            <img src={f.url} alt={f.name} className="max-h-[220px] max-w-[320px] object-cover" />
          </a>
        ) : (
          <a key={f.url} href={f.url} target="_blank" rel="noreferrer" download={f.name} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[13px] hover:bg-hover">
            <FileIcon size={16} className="text-fg-muted" />
            <span className="max-w-[220px] truncate font-medium">{f.name}</span>
            <span className="text-xs text-fg-faint">{formatBytes(f.size)}</span>
          </a>
        ),
      )}
    </div>
  );
}

function MessageItem({ m, compact, channelId, onThread, inThread }: { m: Message; compact: boolean; channelId: string; onThread?: () => void; inThread?: boolean }) {
  const me = useMe();
  const openCreateTask = useUI((s) => s.openCreateTask);
  const [editing, setEditing] = useState(false);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['messages', channelId] });
    queryClient.invalidateQueries({ queryKey: ['thread'] });
  };
  const react = (e: string) => api.post(`/chat/messages/${m.id}/reactions`, { emoji: e }).then(refresh);
  return (
    <div className={cn('group relative -mx-2 flex gap-3 rounded-lg px-2 hover:bg-hover/60', compact ? 'py-0.5' : 'mt-3 py-1')}>
      <div className="w-9 shrink-0">
        {!compact ? <Avatar user={m.user} size="lg" /> : <span className="hidden pt-1 text-[10px] text-fg-faint group-hover:block">{format(new Date(m.createdAt), 'HH:mm')}</span>}
      </div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold">{m.user.name}</span>
            <span className="text-[11px] text-fg-faint">{format(new Date(m.createdAt), 'h:mm a')}</span>
            {new Date(m.updatedAt).getTime() - new Date(m.createdAt).getTime() > 2000 && !m.id.startsWith('tmp') && <span className="text-[10px] text-fg-faint">(edited)</span>}
          </div>
        )}
        {editing ? (
          <EditMessage m={m} onDone={() => setEditing(false)} />
        ) : (
          m.body.replace(/<[^>]+>/g, '').trim() && <RichView html={m.body} className={cn('rich-compact text-[14px]', m.id.startsWith('tmp') && 'opacity-60')} />
        )}
        <Attachments files={m.attachments} />
        {Object.keys(m.reactions).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {Object.entries(m.reactions).map(([e, users]) => (
              <button
                key={e}
                onClick={() => react(e)}
                className={cn('flex h-6 items-center gap-1 rounded-full border px-2 text-xs', users.includes(me.id) ? 'border-primary/50 bg-primary-soft text-primary' : 'border-line bg-surface')}
              >
                {e} {users.length}
              </button>
            ))}
          </div>
        )}
        {!inThread && !!m.replyCount && (
          <button onClick={onThread} className="mt-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft">
            <MessagesSquare size={13} /> {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}
            {m.lastReplyAt && <span className="font-normal text-fg-faint">· last {timeAgo(m.lastReplyAt)}</span>}
          </button>
        )}
      </div>
      {!m.id.startsWith('tmp') && (
        <div className="absolute -top-3 right-2 hidden items-center rounded-lg border border-line bg-surface p-0.5 shadow-sm group-hover:flex has-[[data-open]]:flex">
          <Popover
            placement="top-end"
            render={({ close }) => (
              <div className="menu flex w-auto min-w-0 gap-0.5 p-1">
                {EMOJIS.map((e) => (
                  <button key={e} className="flex h-8 w-8 items-center justify-center rounded-md text-lg hover:bg-hover" onClick={() => (close(), react(e))}>
                    {e}
                  </button>
                ))}
              </div>
            )}
          >
            <button className="icon-btn h-7 w-7">
              <SmilePlus size={14} />
            </button>
          </Popover>
          {!inThread && (
            <Tooltip content="Reply in thread">
              <button className="icon-btn h-7 w-7" onClick={onThread}>
                <MessagesSquare size={14} />
              </button>
            </Tooltip>
          )}
          <Tooltip content="Create task from message">
            <button className="icon-btn h-7 w-7" onClick={() => openCreateTask({ name: m.body.replace(/<[^>]+>/g, ' ').trim().slice(0, 120), description: m.body })}>
              <CheckSquare size={14} />
            </button>
          </Tooltip>
          {m.userId === me.id && (
            <>
              <button className="icon-btn h-7 w-7" onClick={() => setEditing(true)}>
                <Pencil size={13} />
              </button>
              <button
                className="icon-btn h-7 w-7 hover:text-[#E44C4C]"
                onClick={async () => {
                  if (await confirmDialog({ title: 'Delete message?', confirmText: 'Delete', danger: true })) api.del(`/chat/messages/${m.id}`).then(refresh);
                }}
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Message box with file attachments; used for channels and threads. */
function Composer({ channelId, parentId, placeholder }: { channelId: string; parentId?: string; placeholder: string }) {
  const wd = useWorkspace()!;
  const me = useMe();
  const [html, setHtml] = useState('');
  const [files, setFiles] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const editor = useRef<Editor | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const lastTypingEmit = useRef(0);
  const attach = async (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      setUploading((n) => n + 1);
      const up = await uploadFile(f);
      setUploading((n) => n - 1);
      if (up) setFiles((x) => [...x, up]);
    }
  };
  const empty = !html.replace(/<[^>]+>/g, '').trim();
  const send = async (body = html) => {
    if ((!body.replace(/<[^>]+>/g, '').trim() && !files.length) || uploading) return;
    const key = parentId ? ['thread', parentId] : ['messages', channelId];
    if (!parentId) {
      const optimistic: Message = { id: `tmp-${Date.now()}`, channelId, userId: me.id, user: me, body, reactions: {}, attachments: files, parentId: null, replyCount: 0, lastReplyAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      queryClient.setQueryData<Message[]>(key, (old) => [...(old ?? []), optimistic]);
    }
    const sent = files;
    editor.current?.commands.clearContent();
    setHtml('');
    setFiles([]);
    try {
      await api.post(`/chat/channels/${channelId}/messages`, { body, parentId: parentId ?? null, attachments: sent });
    } catch (e) {
      toast.error(errorMessage(e));
    }
    queryClient.invalidateQueries({ queryKey: ['messages', channelId] });
    queryClient.invalidateQueries({ queryKey: ['channels'] });
    if (parentId) queryClient.invalidateQueries({ queryKey: ['thread', parentId] });
  };
  const onType = (v: string) => {
    setHtml(v);
    if (Date.now() - lastTypingEmit.current > 2000) {
      lastTypingEmit.current = Date.now();
      getSocket()?.emit('chat:typing', { workspaceId: wd.ws.id, channelId });
    }
  };
  return (
    <div
      className="rounded-xl border border-line bg-surface p-2.5 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        attach(e.dataTransfer.files);
      }}
    >
      {(files.length > 0 || uploading > 0) && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {files.map((f) => (
            <span key={f.url} className="flex items-center gap-1.5 rounded-md border border-line bg-subtle py-1 pr-1 pl-2 text-xs">
              {f.mimeType.startsWith('image/') ? <img src={f.url} alt="" className="h-6 w-6 rounded object-cover" /> : <FileIcon size={13} />}
              <span className="max-w-[160px] truncate">{f.name}</span>
              <button className="icon-btn h-5 w-5" onClick={() => setFiles((x) => x.filter((y) => y.url !== f.url))}>
                <X size={11} />
              </button>
            </span>
          ))}
          {uploading > 0 && <span className="px-2 py-1 text-xs text-fg-faint">Uploading…</span>}
        </div>
      )}
      <div className="max-h-[180px] overflow-y-auto">
        <RichEditor value="" onChange={onType} slash={false} compact placeholder={placeholder} onSubmit={send} editorRef={(e) => (editor.current = e)} />
      </div>
      <input ref={picker} type="file" multiple hidden onChange={(e) => e.target.files && attach(e.target.files).then(() => (e.target.value = ''))} />
      <div className="mt-1.5 flex items-center gap-2">
        <Tooltip content="Attach files">
          <button className="icon-btn h-7 w-7" onClick={() => picker.current?.click()}>
            <Paperclip size={14} />
          </button>
        </Tooltip>
        <span className="flex-1 text-[11px] text-fg-faint">Ctrl + Enter to send</span>
        <button className="btn btn-primary btn-sm" disabled={(empty && !files.length) || uploading > 0} onClick={() => send()}>
          <Send size={13} /> Send
        </button>
      </div>
    </div>
  );
}

function ThreadPanel({ rootId, channelId, onClose }: { rootId: string; channelId: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['thread', rootId], queryFn: () => api.get<{ root: Message; replies: Message[] }>(`/chat/messages/${rootId}/replies`) });
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView();
  }, [data?.replies.length]);
  return (
    <div className="flex w-[380px] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <MessagesSquare size={15} className="text-fg-muted" />
        <span className="flex-1 text-[14px] font-semibold">Thread</span>
        <button className="icon-btn h-7 w-7" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {data && (
          <>
            <MessageItem m={data.root} compact={false} channelId={channelId} inThread />
            <div className="my-3 flex items-center gap-2 text-[11px] text-fg-faint">
              {data.replies.length} {data.replies.length === 1 ? 'reply' : 'replies'}
              <div className="h-px flex-1 bg-line" />
            </div>
            {data.replies.map((r) => (
              <MessageItem key={r.id} m={r} compact={false} channelId={channelId} inThread />
            ))}
            <div ref={end} />
          </>
        )}
      </div>
      <div className="shrink-0 p-3">
        <Composer key={rootId} channelId={channelId} parentId={rootId} placeholder="Reply in thread…" />
      </div>
    </div>
  );
}

function EditMessage({ m, onDone }: { m: Message; onDone: () => void }) {
  const [v, setV] = useState(m.body);
  const save = async () => {
    await api.patch(`/chat/messages/${m.id}`, { body: v });
    queryClient.invalidateQueries({ queryKey: ['messages', m.channelId] });
    queryClient.invalidateQueries({ queryKey: ['thread'] });
    onDone();
  };
  return (
    <div className="mt-1 rounded-lg border border-primary/50 bg-surface p-2">
      <RichEditor value={m.body} onChange={setV} slash={false} compact autofocus onSubmit={save} />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn-primary btn-sm" onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

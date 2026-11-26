import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { toast } from 'sonner';
import { format, isSameDay, isToday, isYesterday } from 'date-fns';
import { CheckSquare, Hash, MoreHorizontal, Pencil, Plus, Send, SmilePlus, Trash2, MessageCircle } from 'lucide-react';
import { api, errorMessage, getSocket, onSocket, queryClient } from '../lib/api';
import { useMe, useWorkspace } from '../lib/hooks';
import type { Channel, Message } from '../lib/types';
import { cn, timeAgo } from '../lib/utils';
import { useUI } from '../store/ui';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { MenuItem, Popover, Tooltip } from '../components/ui/Popover';
import { confirmDialog, promptDialog } from '../components/ui/Modal';
import { RichEditor, RichView } from '../components/editor/RichEditor';

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🚀', '👀', '🙏', '✅'];

function dayLabel(d: Date) {
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  return format(d, 'EEEE, MMMM d');
}

export default function ChatPage() {
  const wd = useWorkspace()!;
  const me = useMe();
  const { channelId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const openCreateTask = useUI((s) => s.openCreateTask);
  const { data: channels, isLoading } = useQuery({ queryKey: ['channels', wd.ws.id], queryFn: () => api.get<Channel[]>(`/chat/channels?workspaceId=${wd.ws.id}`) });
  const channel = channels?.find((c) => c.id === channelId) ?? channels?.[0];
  const { data: messages } = useQuery({
    queryKey: ['messages', channel?.id],
    queryFn: () => api.get<Message[]>(`/chat/channels/${channel!.id}/messages`),
    enabled: !!channel,
  });
  const [html, setHtml] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const editor = useRef<Editor | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lastTypingEmit = useRef(0);

  const createChannel = async () => {
    const name = await promptDialog({ title: 'Create a channel', placeholder: 'e.g. design-team', confirmText: 'Create' });
    if (!name) return;
    try {
      const c = await api.post<Channel>('/chat/channels', { workspaceId: wd.ws.id, name });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      navigate(`/chat/${c.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  useEffect(() => {
    if (params.get('new')) {
      setParams({}, { replace: true });
      createChannel();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages?.length, channel?.id]);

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

  const send = async (body = html) => {
    if (!channel || !editor.current || editor.current.isEmpty) return;
    const optimistic: Message = {
      id: `tmp-${Date.now()}`,
      channelId: channel.id,
      userId: me.id,
      user: me,
      body,
      reactions: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    queryClient.setQueryData<Message[]>(['messages', channel.id], (old) => [...(old ?? []), optimistic]);
    editor.current.commands.clearContent();
    setHtml('');
    try {
      await api.post(`/chat/channels/${channel.id}/messages`, { body });
    } catch (e) {
      toast.error(errorMessage(e));
    }
    queryClient.invalidateQueries({ queryKey: ['messages', channel.id] });
    queryClient.invalidateQueries({ queryKey: ['channels'] });
  };

  const onType = (v: string) => {
    setHtml(v);
    if (channel && Date.now() - lastTypingEmit.current > 2000) {
      lastTypingEmit.current = Date.now();
      getSocket()?.emit('chat:typing', { workspaceId: wd.ws.id, channelId: channel.id });
    }
  };

  const grouped = useMemo(() => {
    const out: { day: string; items: { m: Message; compact: boolean }[] }[] = [];
    let prev: Message | null = null;
    for (const m of messages ?? []) {
      const d = new Date(m.createdAt);
      const label = dayLabel(d);
      if (!out.length || out[out.length - 1].day !== label) out.push({ day: label, items: [] });
      const compact = !!prev && prev.userId === m.userId && isSameDay(new Date(prev.createdAt), d) && d.getTime() - new Date(prev.createdAt).getTime() < 5 * 60 * 1000;
      out[out.length - 1].items.push({ m, compact });
      prev = m;
    }
    return out;
  }, [messages]);

  if (isLoading) return <PageLoader />;

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-[240px] shrink-0 flex-col border-r border-line bg-subtle">
        <div className="flex h-12 items-center gap-2 border-b border-line px-3">
          <MessageCircle size={17} className="text-fg-muted" />
          <h1 className="flex-1 text-[15px] font-semibold">Chat</h1>
          <Tooltip content="New channel">
            <button className="icon-btn" onClick={createChannel}>
              <Plus size={15} />
            </button>
          </Tooltip>
        </div>
        <div className="flex-1 space-y-px overflow-y-auto p-2">
          <div className="menu-label">Channels</div>
          {channels?.map((c) => (
            <button
              key={c.id}
              onClick={() => navigate(`/chat/${c.id}`)}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]', c.id === channel?.id ? 'bg-active font-medium text-primary' : 'text-fg-muted hover:bg-hover hover:text-fg')}
            >
              <Hash size={14} />
              <span className="flex-1 truncate">{c.name}</span>
              {c.messages[0] && <span className="text-[10px] text-fg-faint">{timeAgo(c.messages[0].createdAt).replace(' ago', '')}</span>}
            </button>
          ))}
        </div>
      </aside>

      {channel ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-5">
            <Hash size={17} className="text-fg-muted" />
            <h2 className="text-[15px] font-semibold">{channel.name}</h2>
            {channel.description && <span className="truncate border-l border-line pl-3 text-[13px] text-fg-muted">{channel.description}</span>}
            <div className="flex-1" />
            <span className="text-xs text-fg-faint">{channel._count.messages} messages</span>
            <Popover
              placement="bottom-end"
              render={({ close }) => (
                <div className="menu w-[190px]">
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
          </div>
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {!messages?.length && (
              <div className="py-16 text-center">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                  <Hash size={26} />
                </div>
                <p className="text-[16px] font-semibold">Welcome to #{channel.name}</p>
                <p className="text-[13px] text-fg-muted">This is the very beginning of the channel.</p>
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
                  <div key={m.id} className={cn('group relative -mx-2 flex gap-3 rounded-lg px-2 hover:bg-hover/60', compact ? 'py-0.5' : 'mt-3 py-1')}>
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
                      {editingId === m.id ? (
                        <EditMessage m={m} onDone={() => setEditingId(null)} />
                      ) : (
                        <RichView html={m.body} className={cn('rich-compact text-[14px]', m.id.startsWith('tmp') && 'opacity-60')} />
                      )}
                      {Object.keys(m.reactions).length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {Object.entries(m.reactions).map(([e, users]) => (
                            <button
                              key={e}
                              onClick={() => api.post(`/chat/messages/${m.id}/reactions`, { emoji: e }).then(() => queryClient.invalidateQueries({ queryKey: ['messages', channel.id] }))}
                              className={cn('flex h-6 items-center gap-1 rounded-full border px-2 text-xs', users.includes(me.id) ? 'border-primary/50 bg-primary-soft text-primary' : 'border-line bg-surface')}
                            >
                              {e} {users.length}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {!m.id.startsWith('tmp') && (
                      <div className="absolute -top-3 right-2 hidden items-center rounded-lg border border-line bg-surface p-0.5 shadow-sm group-hover:flex has-[[data-open]]:flex">
                        <Popover
                          placement="top-end"
                          render={({ close }) => (
                            <div className="menu flex w-auto min-w-0 gap-0.5 p-1">
                              {EMOJIS.map((e) => (
                                <button
                                  key={e}
                                  className="flex h-8 w-8 items-center justify-center rounded-md text-lg hover:bg-hover"
                                  onClick={() => (close(), api.post(`/chat/messages/${m.id}/reactions`, { emoji: e }).then(() => queryClient.invalidateQueries({ queryKey: ['messages', channel.id] })))}
                                >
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
                        <Tooltip content="Create task from message">
                          <button className="icon-btn h-7 w-7" onClick={() => openCreateTask({ name: m.body.replace(/<[^>]+>/g, ' ').trim().slice(0, 120), description: m.body })}>
                            <CheckSquare size={14} />
                          </button>
                        </Tooltip>
                        {m.userId === me.id && (
                          <>
                            <button className="icon-btn h-7 w-7" onClick={() => setEditingId(m.id)}>
                              <Pencil size={13} />
                            </button>
                            <button
                              className="icon-btn h-7 w-7 hover:text-[#E44C4C]"
                              onClick={async () => {
                                if (await confirmDialog({ title: 'Delete message?', confirmText: 'Delete', danger: true }))
                                  api.del(`/chat/messages/${m.id}`).then(() => queryClient.invalidateQueries({ queryKey: ['messages', channel.id] }));
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="shrink-0 px-5 pb-4">
            <div className="h-5 text-[11px] text-fg-faint">{typers.length > 0 && `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`}</div>
            <div className="rounded-xl border border-line bg-surface p-2.5 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10">
              <div className="max-h-[180px] overflow-y-auto">
                <RichEditor
                  key={channel.id}
                  value=""
                  onChange={onType}
                  slash={false}
                  compact
                  placeholder={`Message #${channel.name} — use @ to mention`}
                  onSubmit={send}
                  editorRef={(e) => (editor.current = e)}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between">
                <span className="text-[11px] text-fg-faint">Ctrl + Enter to send</span>
                <button className="btn btn-primary btn-sm" disabled={!html || html === '<p></p>'} onClick={() => send()}>
                  <Send size={13} /> Send
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1">
          <EmptyState icon={<Hash />} title="No channels yet" action={<button className="btn btn-primary" onClick={createChannel}>Create channel</button>} />
        </div>
      )}
    </div>
  );
}

function EditMessage({ m, onDone }: { m: Message; onDone: () => void }) {
  const [v, setV] = useState(m.body);
  const save = async () => {
    await api.patch(`/chat/messages/${m.id}`, { body: v });
    queryClient.invalidateQueries({ queryKey: ['messages', m.channelId] });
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

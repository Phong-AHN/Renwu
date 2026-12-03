import { useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { Check, CheckCircle2, CornerDownRight, MessageSquare, MoreHorizontal, Pencil, Send, SmilePlus, Trash2, UserCheck, UserX } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useMe, useWorkspace } from '../../lib/hooks';
import type { Activity, Comment, TaskDetail } from '../../lib/types';
import { cn, dueLabel, formatMinutes, fullDate, priorityMeta, timeAgo } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';
import { MenuItem, Popover, Tooltip } from '../ui/Popover';
import { AssigneeMenu } from './pickers';
import { StatusPill } from '../ui/misc';
import { RichEditor, RichView } from '../editor/RichEditor';
import { confirmDialog } from '../ui/Modal';

const EMOJIS = ['👍', '❤️', '🎉', '😄', '🚀', '👀', '✅', '🔥'];
const refresh = (taskId: string) => {
  queryClient.invalidateQueries({ queryKey: ['task', taskId] });
  queryClient.invalidateQueries({ queryKey: ['tasks'] });
};

export function activityText(a: Activity) {
  const d = a.data;
  switch (a.type) {
    case 'created':
      if (d.duplicatedFrom) return <>duplicated this task from <b>{d.duplicatedFrom}</b></>;
      if (d.recurringFrom) return <>created the next occurrence of <b>{d.recurringFrom}</b></>;
      if (d.fromTemplate) return 'created this task from a template';
      if (d.automation) return <>created this task (automation <b>{d.automation}</b>)</>;
      return 'created this task';
    case 'recurrence':
      return d.rule ? <>set this task to repeat: <b>{d.rule}</b></> : 'stopped this task from repeating';
    case 'recurred':
      return d.newTask ? 'completed this occurrence — the next one was created' : <>completed this occurrence — it reopened{d.due ? <> for <b>{new Date(d.due).toLocaleDateString()}</b></> : null}</>;
    case 'recurrence_ended':
      return 'completed the last occurrence of this repeating task';
    case 'automation':
      return (
        <>
          ran automation <b>{d.name}</b>
          {Array.isArray(d.did) && d.did.length ? <span className="text-fg-muted"> ({d.did.join(', ')})</span> : null}
        </>
      );
    case 'merged':
      return <>merged <b>{(d.names ?? []).join(', ')}</b> into this task</>;
    case 'status':
      return (
        <span className="inline-flex flex-wrap items-center gap-1">
          changed status from <StatusPill name={d.from?.name} color={d.from?.color ?? '#87909E'} className="h-[18px] px-1.5 text-[9px]" /> to{' '}
          <StatusPill name={d.to?.name} color={d.to?.color ?? '#87909E'} className="h-[18px] px-1.5 text-[9px]" />
        </span>
      );
    case 'name':
      return <>renamed this task to <b>{d.to}</b></>;
    case 'description':
      return 'updated the description';
    case 'priority':
      return d.to ? <>set priority to <b style={{ color: priorityMeta(d.to)?.color }}>{priorityMeta(d.to)?.label}</b></> : 'removed priority';
    case 'due_date':
      return d.to ? <>changed due date to <b>{dueLabel(d.to)}</b></> : 'removed the due date';
    case 'start_date':
      return d.to ? <>changed start date to <b>{dueLabel(d.to)}</b></> : 'removed the start date';
    case 'assignee_add':
      return <>assigned to <b>{d.name}</b></>;
    case 'assignee_remove':
      return <>removed assignee <b>{d.name}</b></>;
    case 'tag_add':
      return <>added tag <b>{d.name}</b></>;
    case 'tag_remove':
      return <>removed tag <b>{d.name}</b></>;
    case 'moved':
      return <>moved this task from <b>{d.from}</b> to <b>{d.to}</b></>;
    case 'attachment':
      return <>attached <b>{d.name}</b></>;
    case 'checklist_add':
      return <>created checklist <b>{d.name}</b></>;
    case 'checklist_resolved':
      return <>checked <b>{d.name}</b></>;
    case 'checklist_unresolved':
      return <>unchecked <b>{d.name}</b></>;
    case 'subtask_added':
      return <>added subtask <b>{d.name}</b></>;
    case 'time_tracked':
      return 'tracked time';
    case 'time_estimate':
      return d.to ? <>set time estimate to <b>{formatMinutes(d.to)}</b></> : 'removed the time estimate';
    case 'points':
      return <>set sprint points to <b>{d.to ?? '—'}</b></>;
    case 'field':
      return d.cleared ? <>cleared <b>{d.name}</b></> : <>updated <b>{d.name}</b></>;
    case 'relation_add':
      return <>added relationship <b>{String(d.kind).replace('_', ' ')}</b> {d.name}</>;
    case 'parent':
      return d.to ? <>made this a subtask of <b>{d.to}</b></> : 'made this a top-level task';
    case 'archived':
      return 'archived this task';
    case 'unarchived':
      return 'unarchived this task';
    case 'imported':
      return (
        <>
          imported this task from <b>{d.source ?? 'another app'}</b>
          {d.customId ? ` (${d.customId})` : ''}
        </>
      );
    default:
      return a.type.replace(/_/g, ' ');
  }
}

function Reactions({ comment, taskId }: { comment: Comment; taskId: string }) {
  const me = useMe();
  const wd = useWorkspace();
  const entries = Object.entries(comment.reactions);
  const react = (emoji: string) =>
    api
      .post(`/comments/${comment.id}/reactions`, { emoji })
      .then(() => refresh(taskId))
      .catch((e) => toast.error(errorMessage(e)));
  if (!entries.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {entries.map(([emoji, users]) => (
        <Tooltip key={emoji} content={users.map((u) => wd?.memberMap.get(u)?.name ?? 'Someone').join(', ')}>
          <button
            onClick={() => react(emoji)}
            className={cn(
              'flex h-6 items-center gap-1 rounded-full border px-2 text-xs',
              users.includes(me.id) ? 'border-primary/50 bg-primary-soft text-primary' : 'border-line hover:bg-hover',
            )}
          >
            {emoji} <span className="font-medium">{users.length}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function CommentCard({ comment, replies, taskId }: { comment: Comment; replies: Comment[]; taskId: string }) {
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState('');
  const replyEditor = useRef<Editor | null>(null);

  const save = async () => {
    try {
      await api.patch(`/comments/${comment.id}`, { body: draft });
      setEditing(false);
      refresh(taskId);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const sendReply = async (html = reply) => {
    if (!replyEditor.current || replyEditor.current.isEmpty) return;
    try {
      await api.post(`/tasks/${taskId}/comments`, { body: html, parentId: comment.id });
      replyEditor.current?.commands.clearContent();
      setReply('');
      setReplying(false);
      refresh(taskId);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const react = (emoji: string) => api.post(`/comments/${comment.id}/reactions`, { emoji }).then(() => refresh(taskId));
  const wd = useWorkspace();
  const setComment = (patch: { assigneeId?: string | null; resolved?: boolean }) =>
    api
      .patch(`/comments/${comment.id}`, patch)
      .then(() => (refresh(taskId), queryClient.invalidateQueries({ queryKey: ['assigned-comments'] })))
      .catch((e) => toast.error(errorMessage(e)));

  return (
    <div className={cn('group rounded-xl border bg-surface p-3 shadow-sm', comment.resolved ? 'border-[#00B884]/40' : comment.assignee ? 'border-primary/40' : 'border-line')} data-comment={comment.id}>
      {comment.assignee && (
        <div className={cn('-mx-3 -mt-3 mb-2.5 flex items-center gap-2 rounded-t-xl border-b px-3 py-1.5 text-[12px]', comment.resolved ? 'border-[#00B884]/30 bg-[#00B884]/8' : 'border-primary/20 bg-primary-soft/60')}>
          <UserCheck size={13} className={comment.resolved ? 'text-[#00B884]' : 'text-primary'} />
          <span className="flex-1">
            Assigned to <b>{comment.assignee.id === me.id ? 'you' : comment.assignee.name}</b>
          </span>
          <button
            className={cn('flex items-center gap-1 rounded-md px-2 py-0.5 font-medium', comment.resolved ? 'text-[#00B884] hover:bg-[#00B884]/10' : 'bg-primary text-white hover:bg-primary-hover')}
            onClick={() => setComment({ resolved: !comment.resolved })}
            data-testid="resolve-comment"
          >
            <Check size={12} /> {comment.resolved ? 'Resolved' : 'Resolve'}
          </button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Avatar user={comment.user} size="sm" />
        <span className="text-[13px] font-semibold">{comment.user.name}</span>
        <Tooltip content={fullDate(comment.createdAt)}>
          <span className="text-xs text-fg-faint">{timeAgo(comment.createdAt)}</span>
        </Tooltip>
        {comment.resolved && (
          <span className="flex items-center gap-1 text-[11px] font-medium text-[#00B884]">
            <CheckCircle2 size={12} /> Resolved
          </span>
        )}
        <div className="flex-1" />
        <div className="flex items-center opacity-0 transition-opacity group-hover:opacity-100 has-[[data-open]]:opacity-100">
          <Popover
            placement="bottom-end"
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
            <button className="icon-btn h-6 w-6">
              <SmilePlus size={14} />
            </button>
          </Popover>
          <Popover
            placement="bottom-end"
            render={({ close }) => (
              <div className="menu w-[180px]">
                <MenuItem icon={<CornerDownRight size={14} />} onClick={() => (close(), setReplying(true))}>
                  Reply
                </MenuItem>
                <Popover
                  placement="left-start"
                  render={({ close: closeInner }) => (
                    <AssigneeMenu
                      single
                      title="Assign comment to"
                      members={(wd?.members ?? []).filter((m) => m.role !== 'guest' || m.id === comment.assigneeId)}
                      value={comment.assigneeId ? [comment.assigneeId] : []}
                      onChange={(ids) => (closeInner(), close(), setComment({ assigneeId: ids[0] ?? null }))}
                    />
                  )}
                >
                  <button className="menu-item w-full">
                    <UserCheck size={14} /> {comment.assigneeId ? 'Reassign…' : 'Assign to…'}
                  </button>
                </Popover>
                {comment.assigneeId && (
                  <MenuItem icon={<UserX size={14} />} onClick={() => (close(), setComment({ assigneeId: null }))}>
                    Unassign
                  </MenuItem>
                )}
                <MenuItem
                  icon={<Check size={14} />}
                  onClick={() => (close(), api.patch(`/comments/${comment.id}`, { resolved: !comment.resolved }).then(() => refresh(taskId)))}
                >
                  {comment.resolved ? 'Unresolve' : 'Resolve'}
                </MenuItem>
                {comment.userId === me.id && (
                  <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), setDraft(comment.body), setEditing(true))}>
                    Edit
                  </MenuItem>
                )}
                <MenuItem
                  danger
                  icon={<Trash2 size={14} />}
                  onClick={async () => {
                    close();
                    if (await confirmDialog({ title: 'Delete comment?', confirmText: 'Delete', danger: true }))
                      api.del(`/comments/${comment.id}`).then(() => refresh(taskId)).catch((e) => toast.error(errorMessage(e)));
                  }}
                >
                  Delete
                </MenuItem>
              </div>
            )}
          >
            <button className="icon-btn h-6 w-6">
              <MoreHorizontal size={14} />
            </button>
          </Popover>
        </div>
      </div>
      <div className="mt-1.5 pl-8">
        {editing ? (
          <div className="rounded-lg border border-primary/50 p-2">
            <RichEditor value={draft} onChange={setDraft} slash={false} autofocus compact onSubmit={save} placeholder="Edit comment" />
            <div className="mt-2 flex justify-end gap-1.5">
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={save}>
                Save
              </button>
            </div>
          </div>
        ) : (
          <RichView html={comment.body} className="rich-compact text-[13px]" />
        )}
        <Reactions comment={comment} taskId={taskId} />
        {replies.length > 0 && (
          <div className="mt-3 space-y-3 border-l-2 border-line pl-3">
            {replies.map((r) => (
              <div key={r.id}>
                <div className="flex items-center gap-2">
                  <Avatar user={r.user} size="xs" />
                  <span className="text-xs font-semibold">{r.user.name}</span>
                  <span className="text-[11px] text-fg-faint">{timeAgo(r.createdAt)}</span>
                </div>
                <RichView html={r.body} className="rich-compact mt-1 pl-7 text-[13px]" />
              </div>
            ))}
          </div>
        )}
        {replying ? (
          <div className="mt-3 rounded-lg border border-line p-2 focus-within:border-primary/60">
            <RichEditor value="" onChange={setReply} slash={false} autofocus compact placeholder="Reply…" onSubmit={sendReply} editorRef={(e) => (replyEditor.current = e)} />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button className="btn btn-ghost btn-sm" onClick={() => setReplying(false)}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => sendReply()}>
                Reply
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => setReplying(true)} className="mt-2 text-xs font-medium text-fg-faint hover:text-primary">
            {replies.length ? `Reply (${replies.length})` : 'Reply'}
          </button>
        )}
      </div>
    </div>
  );
}

export function ActivityPanel({ task }: { task: TaskDetail }) {
  const [filter, setFilter] = useState<'all' | 'comments'>('all');
  const [html, setHtml] = useState('');
  const [sending, setSending] = useState(false);
  const [assignTo, setAssignTo] = useState<string | null>(null);
  const wd = useWorkspace();
  const assignee = assignTo ? wd?.memberMap.get(assignTo) : undefined;
  const editorRef = useRef<Editor | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const feed = useMemo(() => {
    const roots = task.comments.filter((c) => !c.parentId);
    const items: ({ kind: 'activity'; at: string; a: Activity } | { kind: 'comment'; at: string; c: Comment })[] = [
      ...roots.map((c) => ({ kind: 'comment' as const, at: c.createdAt, c })),
      ...(filter === 'all' ? task.activities.map((a) => ({ kind: 'activity' as const, at: a.createdAt, a })) : []),
    ];
    return items.sort((x, y) => x.at.localeCompare(y.at));
  }, [task.comments, task.activities, filter]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [feed.length]);

  const send = async (body = html) => {
    if (!editorRef.current || editorRef.current.isEmpty) return;
    setSending(true);
    try {
      await api.post(`/tasks/${task.id}/comments`, { body, assigneeId: assignTo ?? undefined });
      editorRef.current?.commands.clearContent();
      setHtml('');
      setAssignTo(null);
      if (assignTo) queryClient.invalidateQueries({ queryKey: ['assigned-comments'] });
      refresh(task.id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-subtle">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <h3 className="flex-1 text-[14px] font-semibold">Activity</h3>
        <div className="flex rounded-md border border-line bg-surface p-0.5 text-xs">
          {(['all', 'comments'] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={cn('rounded px-2 py-0.5 capitalize', filter === f ? 'bg-hover font-medium' : 'text-fg-muted')}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
        {feed.map((item) =>
          item.kind === 'activity' ? (
            <div key={item.a.id} className="flex items-start gap-2 pl-1 text-[12px] leading-5 text-fg-muted">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-line-strong" />
              <span className="flex-1">
                <b className="font-medium text-fg">{item.a.user.name}</b> {activityText(item.a)}
              </span>
              <Tooltip content={format(new Date(item.a.createdAt), 'PPpp')}>
                <span className="shrink-0 text-[11px] text-fg-faint">{timeAgo(item.a.createdAt)}</span>
              </Tooltip>
            </div>
          ) : (
            <CommentCard key={item.c.id} comment={item.c} replies={task.comments.filter((r) => r.parentId === item.c.id)} taskId={task.id} />
          ),
        )}
        {!feed.length && (
          <div className="py-10 text-center text-[13px] text-fg-faint">
            <MessageSquare className="mx-auto mb-2" size={20} />
            No comments yet
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-line p-3">
        <div className="rounded-xl border border-line bg-surface p-2.5 shadow-sm focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10">
          <div className="max-h-[200px] overflow-y-auto">
            <RichEditor
              value=""
              onChange={setHtml}
              slash={false}
              compact
              placeholder="Write a comment… use @ to mention"
              onSubmit={send}
              editorRef={(e) => (editorRef.current = e)}
            />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex-1 text-[11px] text-fg-faint">Ctrl + Enter to send</span>
            <Popover
              placement="top-end"
              render={({ close }) => (
                <AssigneeMenu
                  single
                  title="Assign this comment to"
                  members={(wd?.members ?? []).filter((m) => m.role !== 'guest')}
                  value={assignTo ? [assignTo] : []}
                  onChange={(ids) => (close(), setAssignTo(ids[0] ?? null))}
                />
              )}
            >
              <button className={cn('btn btn-sm', assignee ? 'btn-secondary text-primary' : 'btn-ghost text-fg-muted')} title="Assign this comment as an action item" data-testid="assign-comment">
                <UserCheck size={13} /> {assignee ? assignee.name.split(' ')[0] : 'Assign'}
              </button>
            </Popover>
            <button className="btn btn-primary btn-sm" disabled={sending || !html || html === '<p></p>'} onClick={() => send()}>
              <Send size={13} /> Comment
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

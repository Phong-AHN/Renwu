import { evalFormula } from '../../lib/formula';
import { useAuth } from '../../store/auth';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage, queryClient } from '../../lib/api';
import { CalendarDays, Hourglass, Plus, Tag as TagIcon, MessageSquare } from 'lucide-react';
import { format } from 'date-fns';
import { getWorkspaceData, taskActions, useWorkspace } from '../../lib/hooks';
import type { CustomField, Task } from '../../lib/types';
import { cn, customId, dueLabel, dueTone, formatDuration, formatMinutes, isDone, parseDuration, timeAgo } from '../../lib/utils';
import { Popover } from '../ui/Popover';
import { Avatar, AvatarGroup, EmptyAvatar } from '../ui/Avatar';
import { PriorityFlag, StatusDot, StatusPill, TagChip, Checkbox } from '../ui/misc';
import { DatePicker } from '../ui/DatePicker';
import { AssigneeMenu, FieldEditor, PriorityMenu, StatusMenu, TagMenu, fieldDisplay } from './pickers';

export function StatusControl({ task, variant = 'pill', className }: { task: Task; variant?: 'pill' | 'dot'; className?: string }) {
  const wd = useWorkspace();
  const statuses = wd?.statusesForList(task.listId) ?? [];
  return (
    <Popover render={({ close }) => <StatusMenu statuses={statuses} value={task.statusId} onChange={(s) => (taskActions.setStatus(task, s), close())} />}>
      {variant === 'dot' ? (
        <button className={cn('flex h-5 w-5 items-center justify-center rounded hover:bg-hover', className)} title={task.status.name}>
          <StatusDot color={task.status.color} done={isDone(task.status.type)} />
        </button>
      ) : (
        <button className={cn('max-w-full', className)}>
          <StatusPill name={task.status.name} color={task.status.color} className="max-w-full cursor-pointer truncate hover:brightness-95" />
        </button>
      )}
    </Popover>
  );
}

export function AssigneeControl({ task, size = 'sm', max = 3 }: { task: Task; size?: 'xs' | 'sm' | 'md'; max?: number }) {
  const wd = useWorkspace();
  return (
    <Popover
      render={() => (
        <AssigneeMenu
          members={wd?.members ?? []}
          value={task.assignees.map((a) => a.id)}
          onChange={(ids) => taskActions.setAssignees(task, ids.map((id) => wd!.memberMap.get(id)!).filter(Boolean))}
        />
      )}
    >
      <button className="flex items-center rounded-full">
        {task.assignees.length ? <AvatarGroup users={task.assignees} size={size} max={max} /> : <EmptyAvatar size={size} />}
      </button>
    </Popover>
  );
}

export function DateControl({
  task,
  field = 'dueDate',
  compact,
  className,
}: {
  task: Task;
  field?: 'dueDate' | 'startDate';
  compact?: boolean;
  className?: string;
}) {
  // Compact cells (board cards, rows) fall back to the start date when there's no due date.
  const shown: 'dueDate' | 'startDate' = compact && field === 'dueDate' && !task.dueDate && task.startDate ? 'startDate' : field;
  const value = task[shown];
  const timeKey = shown === 'dueDate' ? 'dueDateTime' : 'startDateTime';
  return (
    <Popover
      placement="bottom-start"
      render={({ close }) => (
        <DatePicker
          title={shown === 'dueDate' ? 'Due date' : 'Start date'}
          value={value}
          hasTime={!!task[timeKey]}
          onChange={(iso, withTime) => {
            taskActions.update(task, { [shown]: iso, [timeKey]: !!iso && !!withTime });
            if (!withTime) close();
          }}
        />
      )}
    >
      <button className={cn('flex h-6 items-center gap-1 rounded px-1 text-[13px] hover:bg-hover', className)}>
        {value ? (
          <span className={cn(shown === 'dueDate' ? dueTone(task) : 'text-fg-muted', 'whitespace-nowrap')}>
            {shown !== field && <span className="text-fg-faint">Starts </span>}
            {dueLabel(value, !!task[timeKey])}
          </span>
        ) : (
          <CalendarDays size={compact ? 13 : 15} className="text-fg-faint" />
        )}
      </button>
    </Popover>
  );
}

export function PriorityControl({ task, showLabel }: { task: Task; showLabel?: boolean }) {
  return (
    <Popover render={({ close }) => <PriorityMenu value={task.priority} onChange={(p) => (taskActions.update(task, { priority: p }), close())} />}>
      <button className="flex h-6 items-center rounded px-1 hover:bg-hover">
        <PriorityFlag priority={task.priority} showLabel={showLabel} />
      </button>
    </Popover>
  );
}

export function TagsControl({ task, wrap }: { task: Task; wrap?: boolean }) {
  return (
    <Popover render={() => <TagMenu value={task.tags} onChange={(tags) => taskActions.setTags(task, tags)} />}>
      <button className={cn('flex min-h-6 max-w-full items-center gap-1 rounded px-1 hover:bg-hover', wrap ? 'flex-wrap py-0.5' : 'overflow-hidden')}>
        {task.tags.length ? (
          task.tags.map((t) => <TagChip key={t.id} name={t.name} color={t.color} />)
        ) : (
          <TagIcon size={14} className="text-fg-faint" />
        )}
      </button>
    </Popover>
  );
}

export function EstimateControl({ task }: { task: Task }) {
  const [text, setText] = useState('');
  return (
    <Popover
      onOpenChange={(o) => o && setText(formatMinutes(task.timeEstimate))}
      render={({ close }) => (
        <div className="menu w-[220px] p-2">
          <div className="menu-label px-0">Time estimate</div>
          <input
            autoFocus
            className="input"
            placeholder="e.g. 2h 30m"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                taskActions.update(task, { timeEstimate: parseDuration(text) });
                close();
              }
            }}
          />
          <p className="mt-1.5 text-[11px] text-fg-faint">Press Enter to save · empty to clear</p>
          {task.assignees.length > 1 && <AssigneeEstimates task={task} />}
        </div>
      )}
    >
      <button className="flex h-6 items-center gap-1 rounded px-1 text-[13px] text-fg-muted hover:bg-hover">
        {task.timeEstimate ? formatMinutes(task.timeEstimate) : <Hourglass size={14} className="text-fg-faint" />}
      </button>
    </Popover>
  );
}

export function PointsControl({ task }: { task: Task }) {
  const [text, setText] = useState('');
  return (
    <Popover
      onOpenChange={(o) => o && setText(task.points?.toString() ?? '')}
      render={({ close }) => (
        <div className="menu w-[180px] p-2">
          <div className="menu-label px-0">Sprint points</div>
          <input
            autoFocus
            type="number"
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                taskActions.update(task, { points: text === '' ? null : Number(text) });
                close();
              }
            }}
          />
        </div>
      )}
    >
      <button className="flex h-6 min-w-6 items-center justify-center rounded px-1 text-[13px] text-fg-muted hover:bg-hover">
        {task.points ?? <span className="text-fg-faint">–</span>}
      </button>
    </Popover>
  );
}

export function FieldControl({ task, field, className }: { task: Task; field: CustomField; className?: string }) {
  const value = task.fields[field.id];
  if (field.type === 'checkbox') {
    return <Checkbox checked={!!value} onChange={(v) => taskActions.setField(task, field.id, v)} className={className} />;
  }
  if (field.type === 'formula') {
    const wd = getWorkspaceData();
    const v = evalFormula(field, task, wd?.fields ?? []);
    return <span className={cn('flex h-6 items-center px-1 text-[13px] tabular-nums', v === null && 'text-fg-faint', className)} title={field.config.expression}>{v === null ? '–' : v.toLocaleString()}</span>;
  }
  if (field.type === 'voting') {
    const me = getWorkspaceData() ? currentUserId() : '';
    const voters: string[] = Array.isArray(value) ? (value as string[]) : [];
    const mine = voters.includes(me);
    return (
      <button
        className={cn('flex h-6 items-center gap-1 rounded px-1.5 text-[13px]', mine ? 'bg-primary-soft text-primary' : 'hover:bg-hover', className)}
        onClick={(e) => (e.stopPropagation(), taskActions.setField(task, field.id, mine ? voters.filter((x) => x !== me) : [...voters, me]))}
        title={mine ? 'Remove your vote' : 'Vote'}
      >
        👍 <span className="tabular-nums">{voters.length}</span>
      </button>
    );
  }
  const display = fieldDisplay(field, value);
  return (
    <Popover render={({ close }) => <FieldEditor field={field} value={value} onChange={(v) => taskActions.setField(task, field.id, v)} close={close} />}>
      <button className={cn('flex h-6 w-full min-w-0 items-center rounded px-1 text-left text-[13px] hover:bg-hover', className)}>
        {display ?? <span className="text-fg-faint">–</span>}
      </button>
    </Popover>
  );
}

/** Renders the cell for a given column id in List/Table views. */
export function TaskCell({ task, column }: { task: Task; column: string }) {
  const wd = getWorkspaceData();
  switch (column) {
    case 'assignees':
      return <AssigneeControl task={task} />;
    case 'dueDate':
      return <DateControl task={task} field="dueDate" />;
    case 'startDate':
      return <DateControl task={task} field="startDate" />;
    case 'priority':
      return <PriorityControl task={task} />;
    case 'status':
      return <StatusControl task={task} />;
    case 'tags':
      return <TagsControl task={task} />;
    case 'timeEstimate':
      return <EstimateControl task={task} />;
    case 'points':
      return <PointsControl task={task} />;
    case 'timeSpent':
      return <span className="px-1 text-[13px] text-fg-muted">{task.timeSpent ? formatDuration(task.timeSpent) : '–'}</span>;
    case 'list':
      return <span className="truncate px-1 text-[13px] text-fg-muted">{task.list.name}</span>;
    case 'createdAt':
      return <span className="px-1 text-[13px] text-fg-muted">{format(new Date(task.createdAt), 'MMM d')}</span>;
    case 'updatedAt':
      return <span className="px-1 text-[13px] text-fg-muted">{timeAgo(task.updatedAt)}</span>;
    case 'comments':
      return (
        <span className="flex items-center gap-1 px-1 text-[13px] text-fg-muted">
          <MessageSquare size={13} /> {task.commentCount}
        </span>
      );
    case 'id':
      return <span className="px-1 font-mono text-[12px] text-fg-muted">{customId(wd?.ws.prefix, task.seq)}</span>;
    default: {
      if (column.startsWith('cf:')) {
        const field = wd?.fields.find((f) => f.id === column.slice(3));
        return field ? <FieldControl task={task} field={field} /> : null;
      }
      return null;
    }
  }
}

export function AddButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-fg-muted hover:bg-hover hover:text-fg">
      <Plus size={14} /> {label}
    </button>
  );
}

/** Split a task's estimate between its assignees (the total is their sum). */
function AssigneeEstimates({ task }: { task: Task }) {
  const save = async (userId: string, text: string) => {
    const minutes = text.trim() ? parseDuration(text) : null;
    try {
      await api.put(`/tasks/${task.id}/assignees/${userId}/estimate`, { minutes });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task', task.id] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="mt-2 border-t border-line pt-2">
      <div className="menu-label px-0">Per assignee</div>
      {task.assignees.map((u) => (
        <div key={u.id} className="mb-1 flex items-center gap-2">
          <Avatar user={u} size="xs" />
          <span className="flex-1 truncate text-xs">{u.name}</span>
          <input
            className="input h-7 w-[80px] px-2 text-xs"
            placeholder="—"
            defaultValue={formatMinutes(task.assigneeEstimates?.[u.id] ?? null)}
            onBlur={(e) => e.target.value !== formatMinutes(task.assigneeEstimates?.[u.id] ?? null) && save(u.id, e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        </div>
      ))}
    </div>
  );
}

const currentUserId = () => useAuth.getState().user?.id ?? '';

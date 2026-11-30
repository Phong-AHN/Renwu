import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Calendar, Flag, ListIcon, Tag as TagIcon, Users, X, LayoutTemplate } from 'lucide-react';
import { toast } from 'sonner';
import { taskActions, useWorkspace } from '../../lib/hooks';
import { useUI } from '../../store/ui';
import type { Tag } from '../../lib/types';
import { cn, dueLabel, priorityMeta } from '../../lib/utils';
import { Modal } from '../ui/Modal';
import { TemplateMenu } from '../library/Templates';
import { Popover } from '../ui/Popover';
import { AvatarGroup } from '../ui/Avatar';
import { PriorityFlag, StatusDot, StatusPill, TagChip } from '../ui/misc';
import { DatePicker } from '../ui/DatePicker';
import { AssigneeMenu, ListPicker, PriorityMenu, StatusMenu, TagMenu } from './pickers';
import { RichEditor } from '../editor/RichEditor';

export function CreateTaskModal() {
  const defaults = useUI((s) => s.createTask);
  const close = useUI((s) => s.closeCreateTask);
  const openTask = useUI((s) => s.openTask);
  const wd = useWorkspace();
  const lastList = useMemo(() => {
    const r = useUI.getState().recents.find((x) => x.type === 'list');
    return r?.id;
  }, [defaults]); // eslint-disable-line react-hooks/exhaustive-deps

  const [listId, setListId] = useState<string>('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [statusName, setStatusName] = useState<string | undefined>();
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string | null>(null);
  const [priority, setPriority] = useState<number | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!defaults || !wd) return;
    const fallback = (lastList && wd.listMap.has(lastList) ? lastList : undefined) ?? wd.lists[0]?.id ?? '';
    setListId(defaults.listId && wd.listMap.has(defaults.listId) ? defaults.listId : fallback);
    setName(defaults.name ?? '');
    setDescription(defaults.description ?? '');
    setStatusName(defaults.statusName);
    setAssigneeIds(defaults.assigneeIds ?? []);
    setDueDate(defaults.dueDate ?? null);
    setStartDate(defaults.startDate ?? null);
    setPriority(defaults.priority ?? null);
    setTags([]);
  }, [defaults]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!defaults || !wd) return null;
  const list = wd.listMap.get(listId);
  const statuses = list ? wd.statusesForList(list.id) : [];
  const status = statuses.find((s) => s.name.toLowerCase() === statusName?.toLowerCase()) ?? statuses[0];
  const space = list ? wd.spaceMap.get(list.spaceId) : undefined;

  const submit = async (open = false) => {
    if (!name.trim()) return toast.error('Give your task a name');
    if (!list) return toast.error('Choose a List');
    setBusy(true);
    const t = await taskActions.create({
      listId: list.id,
      parentId: defaults.parentId,
      name: name.trim(),
      description,
      statusId: status?.id,
      assigneeIds,
      dueDate,
      startDate,
      priority,
      tagIds: tags.map((x) => x.id),
    });
    setBusy(false);
    if (!t) return;
    close();
    toast.success('Task created', { action: { label: 'Open', onClick: () => openTask(t.id) } });
    if (open) openTask(t.id);
  };

  return (
    <Modal open onClose={close} width={720}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="rounded-md bg-primary-soft px-2 py-1 text-xs font-semibold text-primary">Task</span>
        <Popover render={({ close: c }) => <ListPicker value={listId} onChange={(id) => (setListId(id), c())} />}>
          <button className="btn btn-ghost btn-sm gap-1.5 border border-line">
            <ListIcon size={13} />
            {space && <span className="text-fg-muted">{space.name} /</span>}
            {list?.name ?? 'Choose List'}
            <ChevronDown size={12} />
          </button>
        </Popover>
        {list && (
          <Popover render={() => <TemplateMenu type="task" target={{ listId: list.id, parentId: defaults.parentId ?? null }} onDone={(res) => (close(), openTask(res.id))} />}>
            <button className="btn btn-ghost btn-sm gap-1.5 text-fg-muted">
              <LayoutTemplate size={13} /> Templates
            </button>
          </Popover>
        )}
        <div className="flex-1" />
        <button className="icon-btn" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <div className="px-5 pt-4">
        <input
          autoFocus
          className="w-full bg-transparent text-[20px] font-semibold outline-none placeholder:text-fg-faint"
          placeholder="Task Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit(e.ctrlKey || e.metaKey);
            }
          }}
        />
        <div className="mt-2 max-h-[240px] min-h-[80px] overflow-y-auto">
          <RichEditor value={description} onChange={setDescription} placeholder="Add description, or type '/' for commands" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-5 py-3">
        <Popover render={({ close: c }) => <StatusMenu statuses={statuses} value={status?.id} onChange={(s) => (setStatusName(s.name), c())} />}>
          <button className="btn btn-secondary btn-sm">
            {status ? <StatusPill name={status.name} color={status.color} className="h-5 px-1.5 text-[10px]" /> : <StatusDot color="#87909E" />}
          </button>
        </Popover>
        <Popover render={() => <AssigneeMenu members={wd.members} value={assigneeIds} onChange={setAssigneeIds} />}>
          <button className="btn btn-secondary btn-sm">
            {assigneeIds.length ? (
              <AvatarGroup users={assigneeIds.map((id) => wd.memberMap.get(id)!).filter(Boolean)} size="xs" />
            ) : (
              <>
                <Users size={13} /> Assignee
              </>
            )}
          </button>
        </Popover>
        <Popover render={({ close: c }) => <DatePicker title="Start date" value={startDate} onChange={(v) => (setStartDate(v), c())} />}>
          <button className="btn btn-secondary btn-sm">
            <Calendar size={13} /> {startDate ? `Start ${dueLabel(startDate)}` : 'Start date'}
          </button>
        </Popover>
        <Popover render={({ close: c }) => <DatePicker title="Due date" value={dueDate} onChange={(v) => (setDueDate(v), c())} />}>
          <button className={cn('btn btn-secondary btn-sm', dueDate && 'text-primary')}>
            <Calendar size={13} /> {dueDate ? dueLabel(dueDate) : 'Due date'}
          </button>
        </Popover>
        <Popover render={({ close: c }) => <PriorityMenu value={priority} onChange={(p) => (setPriority(p), c())} />}>
          <button className="btn btn-secondary btn-sm">
            {priority ? <PriorityFlag priority={priority} size={13} /> : <Flag size={13} />} {priorityMeta(priority)?.label ?? 'Priority'}
          </button>
        </Popover>
        <Popover render={() => <TagMenu value={tags} onChange={setTags} />}>
          <button className="btn btn-secondary btn-sm">
            {tags.length ? tags.map((t) => <TagChip key={t.id} name={t.name} color={t.color} />) : (
              <>
                <TagIcon size={13} /> Tags
              </>
            )}
          </button>
        </Popover>
      </div>
      <div className="flex items-center justify-between border-t border-line px-5 py-3">
        <span className="text-xs text-fg-faint">Enter to create · Ctrl+Enter to create & open</span>
        <div className="flex gap-2">
          <button className="btn btn-secondary" disabled={busy} onClick={() => submit(true)}>
            Create & open
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => submit(false)}>
            Create Task
          </button>
        </div>
      </div>
    </Modal>
  );
}

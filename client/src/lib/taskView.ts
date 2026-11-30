import { addDays, differenceInCalendarDays, endOfWeek, startOfDay } from 'date-fns';
import type { CustomField, FilterRule, GroupBy, List, Member, Status, Tag, Task, ViewConfig } from './types';
import { PRIORITIES, STATUS_TYPE_ORDER, isDone, fieldText } from './utils';

export interface Group {
  key: string;
  label: string;
  color: string;
  kind: GroupBy;
  value: any;
  tasks: Task[];
  avatar?: Member;
  statusType?: string;
}

export interface ViewContext {
  userId: string;
  search: string;
  statuses: Status[];
  members: Member[];
  tags: Tag[];
  lists: List[];
  fields: CustomField[];
}

/* ----------------------------- Filtering ----------------------------- */

const DUE_PRESETS: Record<string, (d: Date | null) => boolean> = {
  overdue: (d) => !!d && startOfDay(d) < startOfDay(new Date()),
  today: (d) => !!d && differenceInCalendarDays(d, new Date()) === 0,
  tomorrow: (d) => !!d && differenceInCalendarDays(d, new Date()) === 1,
  this_week: (d) => !!d && d >= startOfDay(new Date()) && d <= endOfWeek(new Date(), { weekStartsOn: 1 }),
  next_7: (d) => !!d && d >= startOfDay(new Date()) && d < addDays(startOfDay(new Date()), 8),
  next_week: (d) => {
    if (!d) return false;
    const start = addDays(endOfWeek(new Date(), { weekStartsOn: 1 }), 1);
    return d >= startOfDay(start) && d <= endOfWeek(start, { weekStartsOn: 1 });
  },
  no_date: (d) => !d,
  has_date: (d) => !!d,
};

export const FILTER_FIELDS = [
  { id: 'status', label: 'Status' },
  { id: 'assignee', label: 'Assignee' },
  { id: 'priority', label: 'Priority' },
  { id: 'tag', label: 'Tags' },
  { id: 'dueDate', label: 'Due date' },
  { id: 'startDate', label: 'Start date' },
  { id: 'list', label: 'List' },
  { id: 'name', label: 'Task name' },
] as const;

export const DATE_PRESETS = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'this_week', label: 'This week' },
  { id: 'next_week', label: 'Next week' },
  { id: 'next_7', label: 'Next 7 days' },
  { id: 'has_date', label: 'Is set' },
  { id: 'no_date', label: 'Is not set' },
];

function matchRule(task: Task, rule: FilterRule): boolean {
  const v = rule.value;
  const arr: string[] = Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v];
  const anyOf = (vals: string[]) => (arr.length ? arr.some((x) => vals.includes(x)) : true);
  switch (rule.field) {
    case 'status': {
      const name = task.status.name.toLowerCase();
      const hit = anyOf([name]);
      return rule.op === 'is_not' ? !hit || !arr.length : hit;
    }
    case 'assignee': {
      const ids = task.assignees.map((a) => a.id);
      if (rule.op === 'is_set') return ids.length > 0;
      if (rule.op === 'is_not_set') return ids.length === 0;
      const hit = anyOf(ids);
      return rule.op === 'is_not' ? !hit || !arr.length : hit;
    }
    case 'priority': {
      const p = String(task.priority ?? 'none');
      if (rule.op === 'is_set') return task.priority !== null;
      if (rule.op === 'is_not_set') return task.priority === null;
      const hit = anyOf([p]);
      return rule.op === 'is_not' ? !hit || !arr.length : hit;
    }
    case 'tag': {
      const ids = task.tags.map((t) => t.id);
      if (rule.op === 'is_set') return ids.length > 0;
      if (rule.op === 'is_not_set') return ids.length === 0;
      const hit = anyOf(ids);
      return rule.op === 'is_not' ? !hit || !arr.length : hit;
    }
    case 'list': {
      const hit = anyOf([task.listId]);
      return rule.op === 'is_not' ? !hit || !arr.length : hit;
    }
    case 'dueDate':
    case 'startDate': {
      const raw = task[rule.field];
      const d = raw ? new Date(raw) : null;
      const preset = DUE_PRESETS[v as string];
      return preset ? preset(d) : true;
    }
    case 'name': {
      const q = String(v ?? '').toLowerCase();
      const hit = task.name.toLowerCase().includes(q);
      return rule.op === 'not_contains' ? !hit : hit;
    }
    default: {
      if (rule.field.startsWith('cf:')) {
        const val = task.fields[rule.field.slice(3)];
        const empty = val === undefined || val === null || val === '' || (Array.isArray(val) && !val.length);
        if (rule.op === 'is_set') return !empty;
        if (rule.op === 'is_not_set') return empty;
        if (!arr.length) return true;
        const vals = Array.isArray(val) ? val.map(String) : [fieldText(val)];
        if (rule.op === 'contains') return vals.some((x) => x.toLowerCase().includes(String(v).toLowerCase()));
        return anyOf(vals);
      }
      return true;
    }
  }
}

export function filterTasks(tasks: Task[], config: ViewConfig, ctx: Pick<ViewContext, 'userId' | 'search'>) {
  const q = ctx.search.trim().toLowerCase();
  const rules = config.filters.filter((r) => r.field);
  return tasks.filter((t) => {
    if (!config.showClosed && t.status.type === 'closed') return false;
    if (config.meMode && !t.assignees.some((a) => a.id === ctx.userId)) return false;
    if (q && !t.name.toLowerCase().includes(q) && !String(t.seq).includes(q.replace(/^\D+-/, ''))) return false;
    if (!rules.length) return true;
    return config.filterMatch === 'any' ? rules.some((r) => matchRule(t, r)) : rules.every((r) => matchRule(t, r));
  });
}

/* ----------------------------- Sorting ----------------------------- */

type SortRule = NonNullable<ViewConfig['sort']>;

/** Sortable value of a custom field (dropdowns sort by option order). */
function fieldSortValue(t: Task, f: CustomField | undefined): number | string | null {
  if (!f) return null;
  const v = t.fields[f.id];
  if (v === null || v === undefined || v === '') return null;
  switch (f.type) {
    case 'dropdown':
      return (f.config.options ?? []).findIndex((o) => o.id === v);
    case 'labels':
      return Array.isArray(v) && v.length ? Math.min(...v.map((id) => (f.config.options ?? []).findIndex((o) => o.id === id))) : null;
    case 'date':
      return new Date(String(v)).getTime();
    case 'checkbox':
      return v ? 1 : 0;
    case 'number':
    case 'currency':
    case 'rating':
    case 'progress':
      return Number(v);
    default:
      return fieldText(v).toLowerCase();
  }
}

export function sortTasks(tasks: Task[], sort: ViewConfig['sort'], sort2?: ViewConfig['sort2'], fields: CustomField[] = []) {
  const copy = [...tasks];
  if (!sort) return copy.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
  const ts = (s: string | null) => (s ? new Date(s).getTime() : null);
  const cmp = (rule: SortRule) => {
    const dir = rule.dir === 'desc' ? -1 : 1;
    const nullsLast = (a: number | string | null, b: number | string | null) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b)) * dir;
      return (a - b) * dir;
    };
    return (a: Task, b: Task): number => {
      if (rule.field.startsWith('cf:')) {
        const f = fields.find((x) => x.id === rule.field.slice(3));
        return nullsLast(fieldSortValue(a, f), fieldSortValue(b, f));
      }
      switch (rule.field) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'dueDate':
          return nullsLast(ts(a.dueDate), ts(b.dueDate));
        case 'startDate':
          return nullsLast(ts(a.startDate), ts(b.startDate));
        case 'priority':
          return nullsLast(a.priority, b.priority);
        case 'createdAt':
          return nullsLast(ts(a.createdAt), ts(b.createdAt));
        case 'updatedAt':
          return nullsLast(ts(a.updatedAt), ts(b.updatedAt));
        case 'timeEstimate':
          return nullsLast(a.timeEstimate, b.timeEstimate);
        case 'points':
          return nullsLast(a.points, b.points);
        case 'status':
          return (STATUS_TYPE_ORDER[a.status.type] - STATUS_TYPE_ORDER[b.status.type] || a.status.order - b.status.order) * dir;
        default:
          return 0;
      }
    };
  };
  const first = cmp(sort);
  const second = sort2 ? cmp(sort2) : null;
  return copy.sort((a, b) => first(a, b) || (second ? second(a, b) : 0) || a.order - b.order);
}

/** Custom field types that make sense as groups (Board columns / List sections). */
export const GROUPABLE_FIELD_TYPES = ['dropdown', 'labels', 'checkbox', 'rating'];

/* ----------------------------- Grouping ----------------------------- */

export const GROUP_OPTIONS: { id: GroupBy; label: string }[] = [
  { id: 'status', label: 'Status' },
  { id: 'assignee', label: 'Assignee' },
  { id: 'priority', label: 'Priority' },
  { id: 'dueDate', label: 'Due date' },
  { id: 'tag', label: 'Tags' },
  { id: 'list', label: 'List' },
  { id: 'none', label: 'None' },
];

const DUE_GROUPS = [
  { key: 'overdue', label: 'Overdue', color: '#E44C4C' },
  { key: 'today', label: 'Today', color: '#E16B16' },
  { key: 'tomorrow', label: 'Tomorrow', color: '#F8AE00' },
  { key: 'week', label: 'This week', color: '#0AB4FF' },
  { key: 'later', label: 'Later', color: '#7B68EE' },
  { key: 'none', label: 'No due date', color: '#87909E' },
];

function dueBucket(task: Task) {
  if (!task.dueDate) return 'none';
  const diff = differenceInCalendarDays(new Date(task.dueDate), new Date());
  if (diff < 0) return isDone(task.status.type) ? 'later' : 'overdue';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (new Date(task.dueDate) <= endOfWeek(new Date(), { weekStartsOn: 1 })) return 'week';
  return 'later';
}

export function groupTasks(tasks: Task[], groupBy: GroupBy, ctx: ViewContext, opts: { includeEmpty?: boolean } = {}): Group[] {
  const groups: Group[] = [];
  const push = (g: Omit<Group, 'tasks' | 'kind'>, match: (t: Task) => boolean) =>
    groups.push({ ...g, kind: groupBy, tasks: tasks.filter(match) });

  switch (groupBy) {
    case 'status': {
      for (const s of ctx.statuses) {
        push({ key: `status:${s.name.toLowerCase()}`, label: s.name, color: s.color, value: s.name, statusType: s.type }, (t) =>
          t.status.name.toLowerCase() === s.name.toLowerCase(),
        );
      }
      // Tasks whose status isn't in the location set (shouldn't happen, but be safe).
      const known = new Set(ctx.statuses.map((s) => s.name.toLowerCase()));
      const orphans = tasks.filter((t) => !known.has(t.status.name.toLowerCase()));
      if (orphans.length) groups.push({ key: 'status:other', label: 'Other', color: '#87909E', value: null, kind: groupBy, tasks: orphans });
      break;
    }
    case 'assignee': {
      const ids = new Set(tasks.flatMap((t) => t.assignees.map((a) => a.id)));
      for (const m of ctx.members) {
        if (!ids.has(m.id) && !opts.includeEmpty) continue;
        push({ key: `assignee:${m.id}`, label: m.name, color: m.color, value: m.id, avatar: m }, (t) =>
          t.assignees.some((a) => a.id === m.id),
        );
      }
      push({ key: 'assignee:none', label: 'Unassigned', color: '#87909E', value: null }, (t) => !t.assignees.length);
      break;
    }
    case 'priority': {
      for (const p of PRIORITIES) {
        push({ key: `priority:${p.value}`, label: p.label, color: p.color, value: p.value }, (t) => t.priority === p.value);
      }
      push({ key: 'priority:none', label: 'No priority', color: '#87909E', value: null }, (t) => !t.priority);
      break;
    }
    case 'dueDate': {
      for (const d of DUE_GROUPS) push({ key: `due:${d.key}`, label: d.label, color: d.color, value: d.key }, (t) => dueBucket(t) === d.key);
      break;
    }
    case 'tag': {
      for (const tag of ctx.tags) {
        push({ key: `tag:${tag.id}`, label: tag.name, color: tag.color, value: tag.id }, (t) => t.tags.some((x) => x.id === tag.id));
      }
      push({ key: 'tag:none', label: 'No tags', color: '#87909E', value: null }, (t) => !t.tags.length);
      break;
    }
    case 'list': {
      for (const l of ctx.lists) {
        push({ key: `list:${l.id}`, label: l.name, color: l.color || '#7B68EE', value: l.id }, (t) => t.listId === l.id);
      }
      break;
    }
    default: {
      if (groupBy.startsWith('cf:')) {
        const f = ctx.fields.find((x) => x.id === groupBy.slice(3));
        if (f) {
          groupByField(f, tasks, push, opts);
          break;
        }
      }
      groups.push({ key: 'all', label: 'All tasks', color: '#7B68EE', value: null, kind: 'none', tasks });
    }
  }
  return groups;
}

function groupByField(f: CustomField, tasks: Task[], push: (g: Omit<Group, 'tasks' | 'kind'>, match: (t: Task) => boolean) => void, _opts: { includeEmpty?: boolean }) {
  const key = (v: string) => `cf:${f.id}:${v}`;
  const val = (t: Task) => t.fields[f.id];
  switch (f.type) {
    case 'dropdown':
      for (const o of f.config.options ?? []) push({ key: key(o.id), label: o.name, color: o.color, value: o.id }, (t) => val(t) === o.id);
      break;
    case 'labels':
      for (const o of f.config.options ?? []) push({ key: key(o.id), label: o.name, color: o.color, value: o.id }, (t) => Array.isArray(val(t)) && (val(t) as string[]).includes(o.id));
      break;
    case 'checkbox':
      push({ key: key('yes'), label: `${f.name}: yes`, color: '#00B884', value: true }, (t) => !!val(t));
      push({ key: key('no'), label: `${f.name}: no`, color: '#87909E', value: null }, (t) => !val(t));
      return;
    case 'rating':
      for (let i = f.config.max ?? 5; i >= 1; i--) push({ key: key(String(i)), label: '★'.repeat(i), color: '#F8AE00', value: i }, (t) => Number(val(t)) === i);
      break;
  }
  push({ key: key('none'), label: `No ${f.name}`, color: '#87909E', value: null }, (t) => {
    const v = val(t);
    return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  });
}

/** Patch to apply when a task is dropped into a group. null = not allowed. */
export function groupDropPatch(group: Group, task: Task, statusesForList: (listId: string) => Status[]) {
  switch (group.kind) {
    case 'status': {
      const s = statusesForList(task.listId).find((x) => x.name.toLowerCase() === String(group.value).toLowerCase());
      return s ? { kind: 'status' as const, status: s } : null;
    }
    case 'priority':
      return { kind: 'patch' as const, patch: { priority: group.value } };
    case 'assignee':
      return { kind: 'assignee' as const, userId: group.value as string | null };
    case 'list':
      return { kind: 'patch' as const, patch: { listId: group.value } };
    case 'dueDate': {
      const map: Record<string, number | null> = { today: 0, tomorrow: 1, week: 3, later: 14, none: null };
      if (!(group.value in map)) return null;
      const n = map[group.value];
      if (n === null) return { kind: 'patch' as const, patch: { dueDate: null } };
      const d = addDays(new Date(), n);
      d.setHours(17, 0, 0, 0);
      return { kind: 'patch' as const, patch: { dueDate: d.toISOString() } };
    }
    default:
      if (String(group.kind).startsWith('cf:')) {
        const fieldId = String(group.kind).slice(3);
        // Labels can hold several values; dropping only makes sense for single-value fields.
        if (String(group.key).startsWith(`cf:${fieldId}:`) && !Array.isArray(task.fields[fieldId]))
          return { kind: 'field' as const, fieldId, value: group.value };
        return null;
      }
      return { kind: 'none' as const };
  }
}

/** Default values for a task created inside a group. */
export function groupCreateDefaults(group: Group) {
  switch (group.kind) {
    case 'status':
      return { statusName: group.value as string };
    case 'priority':
      return { priority: group.value as number | null };
    case 'assignee':
      return group.value ? { assigneeIds: [group.value as string] } : {};
    case 'list':
      return { listId: group.value as string };
    case 'tag':
      return group.value ? { tagIds: [group.value as string] } : {};
    case 'dueDate': {
      const map: Record<string, number> = { today: 0, tomorrow: 1, week: 3, later: 14, overdue: 0 };
      if (!(group.value in map)) return {};
      const d = addDays(new Date(), map[group.value]);
      d.setHours(17, 0, 0, 0);
      return { dueDate: d.toISOString() };
    }
    default:
      if (String(group.kind).startsWith('cf:') && group.value !== null && group.value !== undefined)
        return { fields: { [String(group.kind).slice(3)]: Array.isArray(group.value) ? group.value : group.value } };
      return {};
  }
}

/** Split tasks into top-level rows + subtask lookup based on the subtasks mode. */
export function arrangeSubtasks(all: Task[], visible: Task[], mode: ViewConfig['subtasks']) {
  if (mode === 'separate') return { roots: visible, children: new Map<string, Task[]>() };
  const ids = new Set(all.map((t) => t.id));
  const visibleIds = new Set(visible.map((t) => t.id));
  const children = new Map<string, Task[]>();
  for (const t of visible) {
    if (t.parentId && ids.has(t.parentId)) {
      if (!children.has(t.parentId)) children.set(t.parentId, []);
      children.get(t.parentId)!.push(t);
    }
  }
  // A subtask whose parent is filtered out is shown as a root so it isn't lost.
  const roots = visible.filter((t) => !t.parentId || !ids.has(t.parentId) || !visibleIds.has(t.parentId));
  return { roots, children };
}

export const COLUMN_DEFS: Record<string, { label: string; width: number }> = {
  assignees: { label: 'Assignee', width: 110 },
  dueDate: { label: 'Due date', width: 112 },
  startDate: { label: 'Start date', width: 112 },
  priority: { label: 'Priority', width: 104 },
  status: { label: 'Status', width: 132 },
  tags: { label: 'Tags', width: 170 },
  timeEstimate: { label: 'Time estimate', width: 116 },
  timeSpent: { label: 'Time tracked', width: 112 },
  points: { label: 'Sprint points', width: 104 },
  list: { label: 'List', width: 150 },
  createdAt: { label: 'Date created', width: 116 },
  updatedAt: { label: 'Date updated', width: 116 },
  comments: { label: 'Comments', width: 92 },
  id: { label: 'Task ID', width: 96 },
};

export function columnLabel(col: string, fields: CustomField[]) {
  if (col.startsWith('cf:')) return fields.find((f) => f.id === col.slice(3))?.name ?? 'Field';
  return COLUMN_DEFS[col]?.label ?? col;
}

export function columnWidth(col: string, fields: CustomField[]) {
  if (col.startsWith('cf:')) {
    const f = fields.find((x) => x.id === col.slice(3));
    return f?.type === 'labels' ? 170 : f?.type === 'text' ? 160 : 130;
  }
  return COLUMN_DEFS[col]?.width ?? 120;
}

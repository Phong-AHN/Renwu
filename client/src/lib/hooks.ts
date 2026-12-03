import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage, queryClient } from './api';
import { useUI } from '../store/ui';
import { useAuth } from '../store/auth';
import { STATUS_TYPE_ORDER, isDone } from './utils';
import type { Bootstrap, CustomField, Folder, List, Location, Member, Space, Status, Tag, Task, TaskDetail, User, View, Workspace, TaskType, Recurrence, UserGroup } from './types';

export const useMe = () => useAuth((s) => s.user)!;

export function useWorkspaces() {
  const token = useAuth((s) => s.token);
  return useQuery({ queryKey: ['workspaces'], queryFn: () => api.get<Workspace[]>('/workspaces'), enabled: !!token });
}

export function useBootstrap() {
  const ws = useUI((s) => s.workspaceId);
  return useQuery({
    queryKey: ['bootstrap', ws],
    queryFn: () => api.get<Bootstrap>(`/workspaces/${ws}/bootstrap`),
    enabled: !!ws,
  });
}

export interface Crumb {
  type: 'space' | 'folder' | 'list' | 'workspace';
  id: string;
  name: string;
  color?: string | null;
}

export interface WorkspaceData {
  ws: Workspace;
  role: Bootstrap['role'];
  members: Member[];
  memberMap: Map<string, Member>;
  groups: UserGroup[];
  spaces: Space[];
  spaceMap: Map<string, Space>;
  folderMap: Map<string, Folder>;
  lists: List[];
  listMap: Map<string, List>;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  fields: CustomField[];
  favorites: Bootstrap['favorites'];
  taskTypes: TaskType[];
  typeMap: Map<string, TaskType>;
  statusesForList: (listId: string) => Status[];
  statusesForLocation: (loc: Location) => Status[];
  listsInLocation: (loc: Location) => List[];
  fieldsForLocation: (loc: Location) => CustomField[];
  fieldsForList: (listId: string) => CustomField[];
  crumbs: (loc: Location) => Crumb[];
  locationName: (loc: Location) => { name: string; color: string | null };
}

export function buildWorkspaceData(b: Bootstrap): WorkspaceData {
  const spaceMap = new Map(b.spaces.map((s) => [s.id, s]));
  const folderMap = new Map<string, Folder>();
  const lists: List[] = [];
  for (const s of b.spaces) {
    for (const f of s.folders) {
      folderMap.set(f.id, f);
      lists.push(...f.lists);
    }
    lists.push(...s.lists);
  }
  const listMap = new Map(lists.map((l) => [l.id, l]));
  const statusesForList = (listId: string) => {
    const l = listMap.get(listId);
    if (!l) return [];
    return l.statuses.length ? l.statuses : spaceMap.get(l.spaceId)?.statuses ?? [];
  };
  const listsInLocation = (loc: Location): List[] => {
    switch (loc.type) {
      case 'list':
        return listMap.has(loc.id) ? [listMap.get(loc.id)!] : [];
      case 'folder':
        return folderMap.get(loc.id)?.lists ?? [];
      case 'space': {
        const s = spaceMap.get(loc.id);
        return s ? [...s.folders.flatMap((f) => f.lists), ...s.lists] : [];
      }
      default:
        return lists;
    }
  };
  const statusesForLocation = (loc: Location) => {
    const seen = new Map<string, Status & { idx: number }>();
    let idx = 0;
    const scopeLists = listsInLocation(loc);
    const pools: Status[][] =
      loc.type === 'space' || loc.type === 'folder' || loc.type === 'workspace'
        ? [
            ...(loc.type === 'workspace' ? b.spaces.map((s) => s.statuses) : [spaceMap.get(scopeLists[0]?.spaceId ?? (loc.type === 'space' ? loc.id : ''))?.statuses ?? []]),
            ...scopeLists.map((l) => statusesForList(l.id)),
          ]
        : [statusesForList(loc.id)];
    for (const pool of pools) {
      for (const s of pool) {
        const key = s.name.toLowerCase();
        if (!seen.has(key)) seen.set(key, { ...s, idx: idx++ });
      }
    }
    return [...seen.values()].sort((a, b) => STATUS_TYPE_ORDER[a.type] - STATUS_TYPE_ORDER[b.type] || a.idx - b.idx);
  };
  const fieldsForList = (listId: string) => {
    const l = listMap.get(listId);
    return b.customFields.filter(
      (f) =>
        ((!f.listId && !f.spaceId) || f.listId === listId || (!f.listId && f.spaceId === l?.spaceId)) &&
        // Imported fields remember the exact Lists they were used on in ClickUp.
        (!f.config.listIds?.length || f.config.listIds.includes(listId)),
    );
  };
  const fieldsForLocation = (loc: Location) => {
    if (loc.type === 'workspace') return b.customFields;
    const scope = listsInLocation(loc);
    const ids = new Set<string>();
    for (const l of scope) fieldsForList(l.id).forEach((f) => ids.add(f.id));
    if (loc.type === 'space') b.customFields.filter((f) => f.spaceId === loc.id && !f.config.listIds?.length).forEach((f) => ids.add(f.id));
    return b.customFields.filter((f) => ids.has(f.id));
  };
  const crumbs = (loc: Location): Crumb[] => {
    if (loc.type === 'workspace') return [{ type: 'workspace', id: loc.id, name: 'Everything' }];
    if (loc.type === 'space') {
      const s = spaceMap.get(loc.id);
      return s ? [{ type: 'space', id: s.id, name: s.name, color: s.color }] : [];
    }
    if (loc.type === 'folder') {
      const f = folderMap.get(loc.id);
      const s = f && spaceMap.get(f.spaceId);
      return f && s
        ? [
            { type: 'space', id: s.id, name: s.name, color: s.color },
            { type: 'folder', id: f.id, name: f.name, color: f.color },
          ]
        : [];
    }
    const l = listMap.get(loc.id);
    if (!l) return [];
    const s = spaceMap.get(l.spaceId)!;
    const f = l.folderId ? folderMap.get(l.folderId) : null;
    return [
      { type: 'space', id: s.id, name: s.name, color: s.color },
      ...(f ? [{ type: 'folder' as const, id: f.id, name: f.name, color: f.color }] : []),
      { type: 'list', id: l.id, name: l.name, color: l.color },
    ];
  };
  const locationName = (loc: Location) => {
    const c = crumbs(loc);
    const last = c[c.length - 1];
    return { name: last?.name ?? 'Not found', color: last?.color ?? null };
  };
  return {
    ws: b.workspace,
    role: b.role,
    members: b.members,
    memberMap: new Map(b.members.map((m) => [m.id, m])),
    groups: b.groups ?? [],
    spaces: b.spaces,
    spaceMap,
    folderMap,
    lists,
    listMap,
    tags: b.tags,
    tagMap: new Map(b.tags.map((t) => [t.id, t])),
    fields: b.customFields,
    favorites: b.favorites,
    taskTypes: b.taskTypes ?? [],
    typeMap: new Map((b.taskTypes ?? []).map((t) => [t.id, t])),
    statusesForList,
    statusesForLocation,
    listsInLocation,
    fieldsForLocation,
    fieldsForList,
    crumbs,
    locationName,
  };
}

export function useWorkspace(): WorkspaceData | null {
  const { data } = useBootstrap();
  return useMemo(() => (data ? buildWorkspaceData(data) : null), [data]);
}

/** Non-hook access for event handlers. */
export function getWorkspaceData(): WorkspaceData | null {
  const ws = useUI.getState().workspaceId;
  const data = queryClient.getQueryData<Bootstrap>(['bootstrap', ws]);
  return data ? buildWorkspaceData(data) : null;
}

export const locationQuery = (loc: Location) =>
  loc.type === 'workspace' ? `workspaceId=${loc.id}` : `${loc.type}Id=${loc.id}`;

export function useTasks(loc: Location | null, opts: { archived?: boolean } = {}) {
  return useQuery({
    queryKey: ['tasks', loc?.type, loc?.id, opts.archived ? 'archived' : 'active'],
    queryFn: () => api.get<Task[]>(`/tasks?${locationQuery(loc!)}${opts.archived ? '&archived=1' : ''}`),
    enabled: !!loc?.id,
  });
}

export function useTaskDetail(id: string | null) {
  return useQuery({
    queryKey: ['task', id],
    queryFn: () => api.get<TaskDetail>(`/tasks/${id}`),
    enabled: !!id,
  });
}

export function useViews(loc: Location | null) {
  return useQuery({
    queryKey: ['views', loc?.type, loc?.id],
    queryFn: () => api.get<View[]>(`/views?parentType=${loc!.type}&parentId=${loc!.id}`),
    enabled: !!loc?.id,
  });
}

/* ----------------------------- Task mutations ----------------------------- */

export interface TaskPatch {
  name?: string;
  description?: string;
  statusId?: string;
  priority?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  startDateTime?: boolean;
  dueDateTime?: boolean;
  recurrence?: Recurrence | null;
  typeId?: string | null;
  timeEstimate?: number | null;
  points?: number | null;
  order?: number;
  listId?: string;
  parentId?: string | null;
  archived?: boolean;
}

export function patchTaskCaches(id: string, patch: Partial<Task>) {
  queryClient.setQueriesData<Task[]>({ queryKey: ['tasks'] }, (old) =>
    Array.isArray(old) ? old.map((t) => (t.id === id ? { ...t, ...patch } : t)) : old,
  );
  queryClient.setQueryData<TaskDetail>(['task', id], (old) => (old ? { ...old, ...patch } : old));
  // Subtask rows rendered inside a parent's detail.
  queryClient.setQueriesData<TaskDetail>({ queryKey: ['task'] }, (old) =>
    old && Array.isArray(old.subtasks) && old.subtasks.some((s) => s.id === id)
      ? { ...old, subtasks: old.subtasks.map((s) => (s.id === id ? { ...s, ...patch } : s)) }
      : old,
  );
}

function removeTaskFromCaches(ids: string[]) {
  const set = new Set(ids);
  queryClient.setQueriesData<Task[]>({ queryKey: ['tasks'] }, (old) =>
    Array.isArray(old) ? old.filter((t) => !set.has(t.id) && !(t.parentId && set.has(t.parentId))) : old,
  );
}

const refreshAfter = (task: Pick<Task, 'id' | 'parentId'>, structural = false) => {
  queryClient.invalidateQueries({ queryKey: ['task', task.id] });
  queryClient.invalidateQueries({ queryKey: ['home'] });
  if (task.parentId) {
    queryClient.invalidateQueries({ queryKey: ['task', task.parentId] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  }
  if (structural) {
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  }
};

async function run<T>(fn: () => Promise<T>, onError?: () => void): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast.error(errorMessage(e));
    onError?.();
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    return undefined;
  }
}

type TaskRef = Pick<Task, 'id' | 'parentId' | 'listId'>;

export const taskActions = {
  async update(task: TaskRef, patch: TaskPatch, optimistic: Partial<Task> = patch as Partial<Task>) {
    patchTaskCaches(task.id, optimistic);
    const structural = ['statusId', 'listId', 'archived', 'parentId'].some((k) => k in patch);
    const t = await run(() => api.patch<Task>(`/tasks/${task.id}`, patch));
    if ('parentId' in patch && task.parentId) queryClient.invalidateQueries({ queryKey: ['task', task.parentId] });
    if (t) {
      const { description: _d, ...rest } = t;
      patchTaskCaches(t.id, 'description' in patch ? t : rest);
      refreshAfter(t, structural);
    }
    return t;
  },
  setStatus(task: TaskRef, status: Pick<Status, 'id' | 'name' | 'color' | 'type' | 'order'>) {
    return this.update(task, { statusId: status.id }, {
      statusId: status.id,
      status,
      closedAt: isDone(status.type) ? new Date().toISOString() : null,
    });
  },
  /** Mark complete: first done/closed status of the task's list (or reopen to first open). */
  toggleComplete(task: Task) {
    const wd = getWorkspaceData();
    const statuses = wd?.statusesForList(task.listId) ?? [];
    const target = isDone(task.status.type)
      ? statuses.find((s) => s.type === 'open') ?? statuses[0]
      : statuses.find((s) => s.type === 'done') ?? statuses.find((s) => s.type === 'closed');
    if (target) return this.setStatus(task, target);
  },
  async setAssignees(task: TaskRef, users: User[]) {
    patchTaskCaches(task.id, { assignees: users });
    const t = await run(() => api.put<Task>(`/tasks/${task.id}/assignees`, { userIds: users.map((u) => u.id) }));
    if (t) refreshAfter(t);
  },
  async setTags(task: TaskRef, tags: Tag[]) {
    patchTaskCaches(task.id, { tags });
    const t = await run(() => api.put<Task>(`/tasks/${task.id}/tags`, { tagIds: tags.map((x) => x.id) }));
    if (t) refreshAfter(t);
  },
  async setField(task: TaskRef & { fields: Task['fields'] }, fieldId: string, value: unknown) {
    patchTaskCaches(task.id, { fields: { ...task.fields, [fieldId]: value } });
    const t = await run(() => api.put<Task>(`/tasks/${task.id}/fields/${fieldId}`, { value }));
    if (t) refreshAfter(t);
  },
  async remove(task: TaskRef) {
    removeTaskFromCaches([task.id]);
    await run(() => api.del(`/tasks/${task.id}`));
    if (useUI.getState().taskId === task.id) useUI.getState().openTask(null);
    refreshAfter(task, true);
  },
  async duplicate(task: TaskRef) {
    const t = await run(() => api.post<Task>(`/tasks/${task.id}/duplicate`));
    if (t) {
      refreshAfter(t, true);
      toast.success('Task duplicated');
    }
    return t;
  },
  async bulk(ids: string[], action: 'update' | 'delete' | 'duplicate', data: Record<string, unknown> = {}) {
    if (action === 'delete') removeTaskFromCaches(ids);
    await run(() => api.post('/tasks/bulk', { ids, action, data }));
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    queryClient.invalidateQueries({ queryKey: ['home'] });
    ids.forEach((id) => queryClient.invalidateQueries({ queryKey: ['task', id] }));
  },
  async create(input: {
    listId?: string;
    parentId?: string | null;
    name: string;
    description?: string;
    statusId?: string;
    statusName?: string;
    priority?: number | null;
    startDate?: string | null;
    dueDate?: string | null;
    assigneeIds?: string[];
    tagIds?: string[];
    order?: number;
    fields?: Record<string, unknown>;
  }) {
    const t = await run(() => api.post<Task>('/tasks', input));
    if (t) {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['home'] });
      if (t.parentId) queryClient.invalidateQueries({ queryKey: ['task', t.parentId] });
    }
    return t;
  },
};

export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: unknown[][]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
}

export interface User {
  id: string;
  name: string;
  email: string;
  color: string;
  avatarUrl?: string | null;
  title?: string | null;
  theme?: 'light' | 'dark' | 'system';
}

export type Role = 'owner' | 'admin' | 'member' | 'guest';
export interface Member extends User {
  role: Role;
  /** Created by an invite/import in this workspace and never signed in. */
  pending?: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  color: string;
  prefix: string;
  role?: Role;
}

export type StatusType = 'open' | 'active' | 'done' | 'closed';
export interface Status {
  id: string;
  name: string;
  color: string;
  type: StatusType;
  order: number;
  spaceId?: string | null;
  listId?: string | null;
}

export interface List {
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  spaceId: string;
  folderId: string | null;
  order: number;
  statuses: Status[];
  taskCount: number;
  sprintStart?: string | null;
  sprintEnd?: string | null;
}

export interface Folder {
  id: string;
  name: string;
  color: string | null;
  spaceId: string;
  order: number;
  sprint?: boolean;
  lists: List[];
}

export interface Space {
  id: string;
  name: string;
  color: string;
  icon: string | null;
  description: string | null;
  private: boolean;
  /** People the Space is shared with (private Spaces, guests). */
  memberIds?: string[];
  order: number;
  statuses: Status[];
  folders: Folder[];
  lists: List[];
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export type FieldType =
  | 'text'
  | 'number'
  | 'dropdown'
  | 'labels'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'email'
  | 'currency'
  | 'rating'
  | 'progress'
  | 'people'
  | 'phone'
  | 'location'
  | 'formula'
  | 'relationship'
  | 'voting';

export interface FieldOption {
  id: string;
  name: string;
  color: string;
}

export interface CustomField {
  id: string;
  name: string;
  type: FieldType;
  spaceId: string | null;
  listId: string | null;
  config: { options?: FieldOption[]; currency?: string; max?: number; precision?: number; listIds?: string[]; expression?: string };
  order: number;
}

export interface Favorite {
  id: string;
  type: 'space' | 'folder' | 'list' | 'doc' | 'dashboard' | 'task' | 'goal';
  entityId: string;
  meta: { name: string; icon?: string | null; color?: string } | null;
}

export interface Bootstrap {
  workspace: Workspace;
  role: Role;
  members: Member[];
  spaces: Space[];
  tags: Tag[];
  customFields: CustomField[];
  favorites: Favorite[];
  taskTypes: TaskType[];
  groups?: UserGroup[];
}

/** A team of people: @handle mentions everyone, assigning it adds everyone. */
export interface UserGroup {
  id: string;
  name: string;
  handle: string;
  color: string;
  memberIds: string[];
}

export interface TaskType {
  id: string;
  name: string;
  icon: string;
  color: string;
  milestone: boolean;
  order: number;
}

export interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  weekdays?: number[];
  on: 'done' | 'schedule';
  createNew?: boolean;
  until?: string | null;
}

export type TemplateType = 'task' | 'list' | 'folder' | 'space' | 'doc';
export interface Template {
  id: string;
  type: TemplateType;
  name: string;
  description: string;
  tasks: number;
  creatorId: string | null;
  createdAt: string;
}

export interface TrashItem {
  id: string;
  type: TemplateType;
  entityId: string;
  name: string;
  location: string;
  tasks: number;
  deletedBy: Member | null;
  deletedAt: string;
  expiresAt: string;
}

export interface Task {
  id: string;
  seq: number;
  workspaceId: string;
  listId: string;
  parentId: string | null;
  name: string;
  description: string;
  statusId: string;
  status: Pick<Status, 'id' | 'name' | 'color' | 'type' | 'order'>;
  priority: number | null;
  startDate: string | null;
  dueDate: string | null;
  dueDateTime?: boolean;
  startDateTime?: boolean;
  recurrence?: Recurrence | null;
  assigneeEstimates?: Record<string, number>;
  typeId?: string | null;
  timeEstimate: number | null;
  points: number | null;
  order: number;
  archived: boolean;
  creatorId: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  list: { id: string; name: string; spaceId: string; folderId: string | null; color: string | null };
  assignees: User[];
  tags: Tag[];
  fields: Record<string, unknown>;
  subtaskCount: number;
  subtaskDone: number;
  checklistTotal: number;
  checklistDone: number;
  commentCount: number;
  attachmentCount: number;
  timeSpent: number;
  watcherIds: string[];
  waitingOn: string[];
  blocking: string[];
  linked: string[];
}

export interface ChecklistItem {
  id: string;
  name: string;
  resolved: boolean;
  assigneeId: string | null;
  assignee: User | null;
  order: number;
}
export interface Checklist {
  id: string;
  name: string;
  order: number;
  items: ChecklistItem[];
}

export interface Comment {
  id: string;
  taskId: string | null;
  userId: string;
  user: User;
  parentId: string | null;
  body: string;
  resolved: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
  /** Assigned comment: an action item for this person until resolved. */
  assigneeId?: string | null;
  assignee?: User | null;
  resolvedAt?: string | null;
}

export interface AssignedComment {
  id: string;
  body: string;
  createdAt: string;
  user: User;
  task: { id: string; name: string; seq: number; status: { name: string; color: string; type: string }; list: { name: string } } | null;
  doc: { id: string; title: string } | null;
}

export interface Activity {
  id: string;
  type: string;
  data: Record<string, any>;
  user: User;
  createdAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  url: string;
  size: number;
  mimeType: string;
  user: User;
  createdAt: string;
}

export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string;
  user: User;
  startedAt: string;
  endedAt: string | null;
  duration: number;
  description: string;
  billable: boolean;
  /** JSON-encoded string[] */
  tags?: string;
  task?: { id: string; name: string; seq: number; listId: string; status: Status };
}

export interface Relation {
  id: string;
  kind: 'waiting_on' | 'blocking' | 'linked';
  task: { id: string; name: string; seq: number; status: Status; listId: string };
}

export interface TaskDetail extends Task {
  publicToken?: string | null;
  subtasks: Task[];
  checklists: Checklist[];
  attachments: Attachment[];
  comments: Comment[];
  activities: Activity[];
  timeEntries: TimeEntry[];
  relations: Relation[];
  watchers: User[];
  creator: User | null;
  location: {
    space: { id: string; name: string; color: string };
    folder: { id: string; name: string } | null;
    list: { id: string; name: string; color: string | null };
  } | null;
  parent: { id: string; name: string; seq: number } | null;
}

export type GroupBy = 'status' | 'assignee' | 'priority' | 'dueDate' | 'tag' | 'list' | 'none' | `cf:${string}`;
export type SortField =
  | 'name'
  | 'dueDate'
  | 'startDate'
  | 'priority'
  | 'createdAt'
  | 'updatedAt'
  | 'status'
  | 'timeEstimate'
  | 'points'
  | `cf:${string}`;

export interface FilterRule {
  id: string;
  field: string; // status | assignee | priority | tag | dueDate | startDate | list | name | cf:<id>
  op: string;
  value: any;
}

export interface ViewConfig {
  groupBy: GroupBy;
  subtasks: 'collapsed' | 'expanded' | 'separate';
  showClosed: boolean;
  columns: string[];
  filters: FilterRule[];
  filterMatch: 'all' | 'any';
  sort: { field: SortField; dir: 'asc' | 'desc' } | null;
  /** Secondary sort ("then by"). */
  sort2?: { field: SortField; dir: 'asc' | 'desc' } | null;
  meMode?: boolean;
  calendarMode?: 'month' | 'week';
  ganttZoom?: 'day' | 'week' | 'month';
  collapsedGroups?: string[];
  expandedGroups?: string[];
  showEmptyGroups?: boolean;
  showArchived?: boolean;
  embedUrl?: string;
  /** Map view: the Location field whose pins are shown. */
  mapFieldId?: string;
}

export type ViewType = 'list' | 'board' | 'calendar' | 'gantt' | 'table' | 'workload' | 'activity' | 'team' | 'timeline' | 'mindmap' | 'form' | 'embed' | 'map';
export interface View {
  id: string;
  name: string;
  type: ViewType;
  parentType: LocationType;
  parentId: string;
  order: number;
  config: ViewConfig;
  /** Only its owner sees it. */
  private?: boolean;
  ownerId?: string | null;
  /** Opened first at this location (unless you last used another view). */
  isDefault?: boolean;
  publicToken?: string | null;
}

export type LocationType = 'workspace' | 'space' | 'folder' | 'list';
export interface Location {
  type: LocationType;
  id: string;
}

export interface DocSummary {
  id: string;
  title: string;
  icon: string | null;
  spaceId: string | null;
  parentId: string | null;
  order: number;
  createdAt: string;
  updatedAt: string;
  creator: User;
  space: { id: string; name: string; color: string } | null;
}
export interface Doc extends DocSummary {
  content: string;
  parent: { id: string; title: string } | null;
  publicToken?: string | null;
}

export interface Widget {
  id: string;
  type: string;
  title: string;
  size: number;
  order: number;
  config: Record<string, any>;
}
export interface Dashboard {
  id: string;
  name: string;
  creator: User;
  createdAt: string;
  updatedAt: string;
  widgets?: Widget[];
  _count?: { widgets: number };
}

export interface GoalTarget {
  id: string;
  name: string;
  type: 'number' | 'currency' | 'boolean' | 'task';
  startValue: number;
  targetValue: number;
  currentValue: number;
  unit: string | null;
  listId: string | null;
  progress: number;
}
export interface Goal {
  id: string;
  name: string;
  description: string;
  color: string;
  folder: string | null;
  dueDate: string | null;
  owner: User;
  ownerId: string;
  createdAt: string;
  targets: GoalTarget[];
  progress: number;
}

export interface Notification {
  id: string;
  type: string;
  text: string;
  read: boolean;
  later: boolean;
  cleared: boolean;
  createdAt: string;
  actor: User | null;
  task: {
    id: string;
    name: string;
    seq: number;
    status: Status;
    list: { id: string; name: string; space: { name: string; color: string } };
  } | null;
}

export interface Channel {
  id: string;
  name: string;
  description: string;
  type: 'channel' | 'private' | 'dm';
  members?: User[];
  unread?: number;
  messages: Message[];
  _count: { messages: number };
}
export interface ChatAttachment {
  name: string;
  url: string;
  size: number;
  mimeType: string;
}
export interface Message {
  id: string;
  channelId: string;
  userId: string;
  user: User;
  body: string;
  reactions: Record<string, string[]>;
  attachments: ChatAttachment[];
  parentId: string | null;
  replyCount?: number;
  lastReplyAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SearchResults {
  tasks: { id: string; name: string; seq: number; status: Status; list: { id: string; name: string; space: { name: string; color: string } } }[];
  lists: { id: string; name: string; color: string | null; space: { name: string; color: string } }[];
  folders: { id: string; name: string; space: { name: string; color: string } }[];
  spaces: { id: string; name: string; color: string }[];
  docs: { id: string; title: string; icon: string | null; updatedAt: string }[];
  people: User[];
}

import { useState, type ReactNode } from 'react';
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  Columns3,
  Eye,
  EyeOff,
  Filter,
  Layers,
  ListTree,
  Plus,
  Search,
  Trash2,
  User as UserIcon,
  X,
  Archive,
} from 'lucide-react';
import { useMe, useWorkspace } from '../../lib/hooks';
import type { CustomField, FilterRule, Location, ViewConfig, ViewType } from '../../lib/types';
import { COLUMN_DEFS, DATE_PRESETS, FILTER_FIELDS, GROUP_OPTIONS, GROUPABLE_FIELD_TYPES } from '../../lib/taskView';
import { PRIORITIES, cn, uid } from '../../lib/utils';
import { MenuItem, Popover } from '../ui/Popover';
import { Avatar } from '../ui/Avatar';
import { PriorityFlag, StatusDot, TagChip } from '../ui/misc';
import { CreateFieldModal } from '../task/CreateFieldModal';

/** Toolbar trigger. Forwards ref + props to the <button> so popovers can anchor to it. */
function ToolbarButton({
  icon,
  children,
  active,
  className,
  ...rest
}: React.ComponentProps<'button'> & { icon: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        'flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium whitespace-nowrap transition-colors',
        active ? 'border-primary/40 bg-primary-soft text-primary' : 'border-line text-fg-muted hover:bg-hover hover:text-fg',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function ViewToolbar({
  loc,
  viewType,
  config,
  setConfig,
  search,
  setSearch,
}: {
  loc: Location;
  viewType: ViewType;
  config: ViewConfig;
  setConfig: (patch: Partial<ViewConfig>) => void;
  search: string;
  setSearch: (v: string) => void;
}) {
  const wd = useWorkspace();
  const me = useMe();
  const [fieldModal, setFieldModal] = useState(false);
  if (!wd) return null;
  const fields = wd.fieldsForLocation(loc);
  const activeFilters = config.filters.filter((f) => f.field).length;
  const supportsGroup = viewType === 'list' || viewType === 'board';
  const supportsColumns = viewType === 'list' || viewType === 'table';
  const groupLabel = GROUP_OPTIONS.find((g) => g.id === config.groupBy)?.label ?? fields.find((f) => `cf:${f.id}` === config.groupBy)?.name ?? 'Status';
  const assigneeFilter = config.filters.find((f) => f.field === 'assignee' && f.op === 'is');
  const quickAssignees: string[] = assigneeFilter?.value ?? [];

  const toggleQuickAssignee = (id: string) => {
    const next = quickAssignees.includes(id) ? quickAssignees.filter((x) => x !== id) : [...quickAssignees, id];
    const others = config.filters.filter((f) => f !== assigneeFilter);
    setConfig({ filters: next.length ? [...others, { id: assigneeFilter?.id ?? uid(), field: 'assignee', op: 'is', value: next }] : others });
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line px-4">
      {supportsGroup && (
        <Popover
          render={({ close }) => (
            <div className="menu w-[200px]">
              <div className="menu-label">Group by</div>
              {GROUP_OPTIONS.filter((g) => viewType !== 'board' || g.id !== 'none').map((g) => (
                <MenuItem key={g.id} onClick={() => (setConfig({ groupBy: g.id, collapsedGroups: [] }), close())} right={config.groupBy === g.id && <Check size={14} className="text-primary" />}>
                  {g.label}
                </MenuItem>
              ))}
              {fields.some((f) => GROUPABLE_FIELD_TYPES.includes(f.type)) && <div className="menu-label">Custom fields</div>}
              {fields
                .filter((f) => GROUPABLE_FIELD_TYPES.includes(f.type))
                .map((f) => (
                  <MenuItem key={f.id} onClick={() => (setConfig({ groupBy: `cf:${f.id}`, collapsedGroups: [] }), close())} right={config.groupBy === `cf:${f.id}` && <Check size={14} className="text-primary" />}>
                    {f.name}
                  </MenuItem>
                ))}
            </div>
          )}
        >
          <ToolbarButton icon={<Layers size={13} />} active={config.groupBy !== 'status'}>
            Group: {groupLabel}
          </ToolbarButton>
        </Popover>
      )}
      {(viewType === 'list' || viewType === 'board' || viewType === 'table') && (
        <Popover
          render={({ close }) => (
            <div className="menu w-[220px]">
              <div className="menu-label">Show subtasks</div>
              {(
                [
                  ['collapsed', 'Collapsed', 'Show as count on parent'],
                  ['expanded', 'Expanded', 'Nested under parent'],
                  ['separate', 'As separate tasks', 'Flat, like any other task'],
                ] as const
              ).map(([id, label, hint]) => (
                <button key={id} className="menu-item items-start" onClick={() => (setConfig({ subtasks: id }), close())}>
                  <span className="flex-1">
                    <span className="block">{label}</span>
                    <span className="block text-[11px] text-fg-faint">{hint}</span>
                  </span>
                  {config.subtasks === id && <Check size={14} className="mt-0.5 text-primary" />}
                </button>
              ))}
            </div>
          )}
        >
          <ToolbarButton icon={<ListTree size={13} />}>Subtasks</ToolbarButton>
        </Popover>
      )}
      <Popover render={() => <SortMenu config={config} setConfig={setConfig} fields={fields} />}>
        <ToolbarButton icon={<ArrowDownUp size={13} />} active={!!config.sort}>
          {config.sort ? `Sort: ${config.sort.field.replace(/([A-Z])/g, ' $1').toLowerCase()}` : 'Sort'}
        </ToolbarButton>
      </Popover>
      <Popover render={() => <FilterMenu loc={loc} config={config} setConfig={setConfig} fields={fields} />}>
        <ToolbarButton icon={<Filter size={13} />} active={activeFilters > 0}>
          Filter{activeFilters > 0 && ` · ${activeFilters}`}
        </ToolbarButton>
      </Popover>
      <ToolbarButton icon={<UserIcon size={13} />} active={!!config.meMode} onClick={() => setConfig({ meMode: !config.meMode })}>
        Me mode
      </ToolbarButton>
      <ToolbarButton icon={config.showClosed ? <Eye size={13} /> : <EyeOff size={13} />} active={config.showClosed} onClick={() => setConfig({ showClosed: !config.showClosed })}>
        Closed
      </ToolbarButton>
      <ToolbarButton icon={<Archive size={13} />} active={!!config.showArchived} onClick={() => setConfig({ showArchived: !config.showArchived })}>
        Archived
      </ToolbarButton>
      <div className="ml-1 hidden items-center -space-x-1 md:flex">
        {wd.members.slice(0, 6).map((m) => (
          <button
            key={m.id}
            onClick={() => toggleQuickAssignee(m.id)}
            className={cn('rounded-full ring-2 transition-transform hover:z-10 hover:scale-110', quickAssignees.includes(m.id) ? 'z-10 ring-primary' : 'ring-app')}
          >
            <Avatar user={m} size="sm" />
          </button>
        ))}
      </div>
      <div className="flex-1" />
      <div className="relative">
        <Search size={13} className="absolute top-1/2 left-2 -translate-y-1/2 text-fg-faint" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search tasks…"
          className="h-7 w-[180px] rounded-md border border-line bg-surface pr-6 pl-7 text-[12px] outline-none focus:w-[240px] focus:border-primary"
          style={{ transition: 'width 150ms' }}
        />
        {search && (
          <button className="absolute top-1/2 right-1.5 -translate-y-1/2 text-fg-faint hover:text-fg" onClick={() => setSearch('')}>
            <X size={12} />
          </button>
        )}
      </div>
      {supportsColumns && (
        <Popover
          placement="bottom-end"
          render={() => (
            <ColumnsMenu
              config={config}
              setConfig={setConfig}
              fields={fields}
              viewType={viewType}
              onCreateField={() => setFieldModal(true)}
            />
          )}
        >
          <ToolbarButton icon={<Columns3 size={13} />}>Columns</ToolbarButton>
        </Popover>
      )}
      {fieldModal && (
        <CreateFieldModal
          listId={loc.type === 'list' ? loc.id : undefined}
          spaceId={loc.type === 'space' ? loc.id : loc.type === 'folder' ? wd.folderMap.get(loc.id)?.spaceId : undefined}
          onClose={() => setFieldModal(false)}
          onCreated={(f) => setConfig({ columns: [...config.columns, `cf:${f.id}`] })}
        />
      )}
      {me && null}
    </div>
  );
}

function SortMenu({ config, setConfig, fields = [] }: { config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void; fields?: CustomField[] }) {
  const [level, setLevel] = useState<1 | 2>(1);
  const opts: { id: NonNullable<ViewConfig['sort']>['field']; label: string }[] = [
    { id: 'name', label: 'Task name' },
    { id: 'status', label: 'Status' },
    { id: 'priority', label: 'Priority' },
    { id: 'dueDate', label: 'Due date' },
    { id: 'startDate', label: 'Start date' },
    { id: 'createdAt', label: 'Date created' },
    { id: 'updatedAt', label: 'Date updated' },
    { id: 'timeEstimate', label: 'Time estimate' },
    { id: 'points', label: 'Sprint points' },
    ...fields.filter((f) => f.type !== 'url' && f.type !== 'email').map((f) => ({ id: `cf:${f.id}` as const, label: f.name })),
  ];
  const key = level === 1 ? 'sort' : 'sort2';
  const current = level === 1 ? config.sort : config.sort2;
  return (
    <div className="menu max-h-[420px] w-[240px] overflow-y-auto">
      <div className="mb-1 flex gap-1 p-0.5">
        {([1, 2] as const).map((l) => (
          <button key={l} disabled={l === 2 && !config.sort} onClick={() => setLevel(l)} className={cn('flex-1 rounded-md py-1 text-xs disabled:opacity-40', level === l ? 'bg-primary-soft font-medium text-primary' : 'text-fg-muted hover:bg-hover')}>
            {l === 1 ? 'Sort by' : 'Then by'}
          </button>
        ))}
      </div>
      {opts.map((o) => (
        <MenuItem
          key={o.id}
          onClick={() => setConfig({ [key]: current?.field === o.id ? { field: o.id, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { field: o.id, dir: 'asc' } })}
          right={current?.field === o.id && <span className="text-[11px] font-medium text-primary">{current.dir === 'asc' ? '↑ Asc' : '↓ Desc'}</span>}
        >
          {o.label}
        </MenuItem>
      ))}
      <div className="menu-sep" />
      <MenuItem icon={<X size={14} />} onClick={() => setConfig(level === 1 ? { sort: null, sort2: null } : { sort2: null })}>
        {level === 1 ? 'Manual order' : 'No secondary sort'}
      </MenuItem>
    </div>
  );
}

function ColumnsMenu({
  config,
  setConfig,
  fields,
  viewType,
  onCreateField,
}: {
  config: ViewConfig;
  setConfig: (p: Partial<ViewConfig>) => void;
  fields: CustomField[];
  viewType: ViewType;
  onCreateField: () => void;
}) {
  const builtIns = Object.keys(COLUMN_DEFS).filter((c) => viewType === 'table' || c !== 'id');
  const toggle = (col: string) =>
    setConfig({ columns: config.columns.includes(col) ? config.columns.filter((c) => c !== col) : [...config.columns, col] });
  const Row = ({ col, label }: { col: string; label: string }) => {
    const on = config.columns.includes(col);
    return (
      <button className="menu-item" onClick={() => toggle(col)}>
        <span className="flex-1">{label}</span>
        <span className={cn('relative h-4 w-7 rounded-full transition-colors', on ? 'bg-primary' : 'bg-line-strong')}>
          <span className={cn('absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all', on ? 'left-3.5' : 'left-0.5')} />
        </span>
      </button>
    );
  };
  return (
    <div className="menu w-[250px]">
      <div className="menu-label">Fields</div>
      {builtIns.map((c) => (
        <Row key={c} col={c} label={COLUMN_DEFS[c].label} />
      ))}
      <div className="menu-label">Custom fields</div>
      {fields.map((f) => (
        <Row key={f.id} col={`cf:${f.id}`} label={f.name} />
      ))}
      <button className="menu-item text-primary" onClick={onCreateField}>
        <Plus size={14} /> Create field
      </button>
    </div>
  );
}

/* ----------------------------- Filters ----------------------------- */

function opsFor(field: string, fields: CustomField[]) {
  if (field === 'dueDate' || field === 'startDate') return [{ id: 'is', label: 'is' }];
  if (field === 'name') return [
    { id: 'contains', label: 'contains' },
    { id: 'not_contains', label: 'does not contain' },
  ];
  if (field === 'status' || field === 'list') return [
    { id: 'is', label: 'is' },
    { id: 'is_not', label: 'is not' },
  ];
  if (field.startsWith('cf:')) {
    const f = fields.find((x) => x.id === field.slice(3));
    if (f?.type === 'dropdown' || f?.type === 'labels') return [
      { id: 'is', label: 'is any of' },
      { id: 'is_set', label: 'is set' },
      { id: 'is_not_set', label: 'is not set' },
    ];
    if (f?.type === 'checkbox') return [
      { id: 'is_set', label: 'is checked' },
      { id: 'is_not_set', label: 'is unchecked' },
    ];
    return [
      { id: 'contains', label: 'contains' },
      { id: 'is_set', label: 'is set' },
      { id: 'is_not_set', label: 'is not set' },
    ];
  }
  return [
    { id: 'is', label: 'is' },
    { id: 'is_not', label: 'is not' },
    { id: 'is_set', label: 'is set' },
    { id: 'is_not_set', label: 'is not set' },
  ];
}

function MultiPick({ options, value, onChange }: { options: { id: string; label: ReactNode }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="menu w-[240px]">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button key={o.id} className="menu-item" onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}>
            <span className="flex flex-1 items-center gap-2 truncate">{o.label}</span>
            {on && <Check size={14} className="text-primary" />}
          </button>
        );
      })}
    </div>
  );
}

function FilterValue({ rule, loc, fields, onChange }: { rule: FilterRule; loc: Location; fields: CustomField[]; onChange: (v: any) => void }) {
  const wd = useWorkspace()!;
  if (rule.op === 'is_set' || rule.op === 'is_not_set') return <span className="flex-1" />;
  const arr: string[] = Array.isArray(rule.value) ? rule.value : [];
  let options: { id: string; label: ReactNode; text: string }[] = [];
  switch (rule.field) {
    case 'status':
      options = wd.statusesForLocation(loc).map((s) => ({
        id: s.name.toLowerCase(),
        text: s.name,
        label: (
          <>
            <StatusDot color={s.color} /> <span className="text-xs font-semibold uppercase">{s.name}</span>
          </>
        ),
      }));
      break;
    case 'assignee':
      options = wd.members.map((m) => ({ id: m.id, text: m.name, label: <><Avatar user={m} size="xs" tooltip={false} /> {m.name}</> }));
      break;
    case 'priority':
      options = [
        ...PRIORITIES.map((p) => ({ id: String(p.value), text: p.label, label: <><PriorityFlag priority={p.value} /> {p.label}</> })),
        { id: 'none', text: 'No priority', label: <>No priority</> },
      ];
      break;
    case 'tag':
      options = wd.tags.map((t) => ({ id: t.id, text: t.name, label: <TagChip name={t.name} color={t.color} /> }));
      break;
    case 'list':
      options = wd.listsInLocation(loc).map((l) => ({ id: l.id, text: l.name, label: <>{l.name}</> }));
      break;
    case 'dueDate':
    case 'startDate':
      return (
        <select className="input h-7 flex-1 text-xs" value={rule.value ?? ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select…</option>
          {DATE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      );
    default: {
      const f = rule.field.startsWith('cf:') ? fields.find((x) => x.id === rule.field.slice(3)) : null;
      if (f && (f.type === 'dropdown' || f.type === 'labels')) {
        options = (f.config.options ?? []).map((o) => ({ id: o.id, text: o.name, label: <span className="rounded px-1.5 text-xs text-white" style={{ background: o.color }}>{o.name}</span> }));
        break;
      }
      return <input className="input h-7 flex-1 text-xs" placeholder="Value" value={rule.value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    }
  }
  const summary = arr.length ? options.filter((o) => arr.includes(o.id)).map((o) => o.text).join(', ') : 'Select…';
  return (
    <Popover render={() => <MultiPick options={options} value={arr} onChange={onChange} />}>
      <button className="input flex h-7 flex-1 items-center justify-between text-left text-xs">
        <span className={cn('truncate', !arr.length && 'text-fg-faint')}>{summary}</span>
        <ChevronDown size={12} className="text-fg-faint" />
      </button>
    </Popover>
  );
}

function FilterMenu({ loc, config, setConfig, fields }: { loc: Location; config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void; fields: CustomField[] }) {
  const rules = config.filters;
  const update = (id: string, patch: Partial<FilterRule>) => setConfig({ filters: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const allFields = [...FILTER_FIELDS.map((f) => ({ id: f.id as string, label: f.label })), ...fields.map((f) => ({ id: `cf:${f.id}`, label: f.name }))];
  return (
    <div className="menu w-[560px] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-semibold">Filters</span>
        {rules.length > 0 && (
          <button className="text-xs text-fg-muted hover:text-[#E44C4C]" onClick={() => setConfig({ filters: [] })}>
            Clear all
          </button>
        )}
      </div>
      <div className="space-y-2">
        {rules.map((r, i) => (
          <div key={r.id} className="flex items-center gap-2">
            <div className="w-14 shrink-0 text-right text-xs text-fg-muted">
              {i === 0 ? (
                'Where'
              ) : i === 1 ? (
                <select className="rounded border border-line bg-surface px-1 py-0.5 text-xs" value={config.filterMatch} onChange={(e) => setConfig({ filterMatch: e.target.value as 'all' | 'any' })}>
                  <option value="all">And</option>
                  <option value="any">Or</option>
                </select>
              ) : config.filterMatch === 'all' ? (
                'and'
              ) : (
                'or'
              )}
            </div>
            <select
              className="input h-7 w-[130px] text-xs"
              value={r.field}
              onChange={(e) => update(r.id, { field: e.target.value, op: opsFor(e.target.value, fields)[0].id, value: undefined })}
            >
              <option value="">Select field</option>
              {allFields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            {r.field && (
              <>
                <select className="input h-7 w-[110px] text-xs" value={r.op} onChange={(e) => update(r.id, { op: e.target.value })}>
                  {opsFor(r.field, fields).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <FilterValue rule={r} loc={loc} fields={fields} onChange={(v) => update(r.id, { value: v })} />
              </>
            )}
            <button className="icon-btn h-7 w-7" onClick={() => setConfig({ filters: rules.filter((x) => x.id !== r.id) })}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <button className="btn btn-ghost btn-sm mt-2 text-primary" onClick={() => setConfig({ filters: [...rules, { id: uid(), field: '', op: 'is', value: undefined }] })}>
        <Plus size={13} /> Add filter
      </button>
    </div>
  );
}

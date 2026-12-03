import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Folder as FolderIcon, ListIcon, Plus, Search, X, Star, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace, getWorkspaceData } from '../../lib/hooks';
import type { CustomField, FieldOption, Member, Status, Tag } from '../../lib/types';
import { PALETTE, PRIORITIES, cn, fieldText, formatMoney, locationValue } from '../../lib/utils';
import { LocationEditor } from './LocationEditor';
import { Avatar, AvatarGroup } from '../ui/Avatar';
import { PriorityFlag, StatusDot, TagChip, SpaceIcon } from '../ui/misc';
import { DatePicker } from '../ui/DatePicker';
import { format } from 'date-fns';

function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative mb-1">
      <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-faint" />
      <input autoFocus className="input h-8 pl-7" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/* ----------------------------- Status ----------------------------- */

const TYPE_LABEL: Record<string, string> = { open: 'Not started', active: 'Active', done: 'Done', closed: 'Closed' };

export function StatusMenu({ statuses, value, onChange }: { statuses: Status[]; value?: string; onChange: (s: Status) => void }) {
  const [q, setQ] = useState('');
  const filtered = statuses.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  const byType = ['open', 'active', 'done', 'closed']
    .map((type) => ({ type, items: filtered.filter((s) => s.type === type) }))
    .filter((g) => g.items.length);
  return (
    <div className="menu w-[230px]">
      <SearchInput value={q} onChange={setQ} placeholder="Search statuses…" />
      {byType.map((g) => (
        <div key={g.type}>
          <div className="menu-label">{TYPE_LABEL[g.type]}</div>
          {g.items.map((s) => (
            <button key={s.id} className="menu-item" onClick={() => onChange(s)} data-active={s.id === value || undefined}>
              <StatusDot color={s.color} done={s.type === 'done' || s.type === 'closed'} />
              <span className="flex-1 truncate text-[12px] font-semibold tracking-wide uppercase">{s.name}</span>
              {s.id === value && <Check size={14} className="text-primary" />}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ----------------------------- Priority ----------------------------- */

export function PriorityMenu({ value, onChange }: { value: number | null; onChange: (p: number | null) => void }) {
  return (
    <div className="menu w-[200px]">
      <div className="menu-label">Task priority</div>
      {PRIORITIES.map((p) => (
        <button key={p.value} className="menu-item" onClick={() => onChange(p.value)} data-active={value === p.value || undefined}>
          <PriorityFlag priority={p.value} />
          <span className="flex-1">{p.label}</span>
          {value === p.value && <Check size={14} className="text-primary" />}
        </button>
      ))}
      <div className="menu-sep" />
      <button className="menu-item text-fg-muted" onClick={() => onChange(null)}>
        <X size={14} /> Clear
      </button>
    </div>
  );
}

/* ----------------------------- Assignees ----------------------------- */

export function AssigneeMenu({
  members,
  value,
  onChange,
  title = 'Assignees',
  single,
}: {
  members: Member[];
  value: string[];
  onChange: (ids: string[]) => void;
  title?: string;
  single?: boolean;
}) {
  const [q, setQ] = useState('');
  const list = members.filter((m) => (m.name + m.email).toLowerCase().includes(q.toLowerCase()));
  const teams = (getWorkspaceData()?.groups ?? []).filter((g) => (g.name + g.handle).toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) => {
    if (single) return onChange(value.includes(id) ? [] : [id]);
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };
  return (
    <div className="menu w-[260px]">
      <SearchInput value={q} onChange={setQ} placeholder="Search or enter email…" />
      <div className="menu-label">{title}</div>
      {list.map((m) => {
        const on = value.includes(m.id);
        return (
          <button key={m.id} className="menu-item" onClick={() => toggle(m.id)}>
            <Avatar user={m} size="sm" tooltip={false} />
            <span className="flex-1 truncate">{m.name}</span>
            {on && <Check size={14} className="text-primary" />}
          </button>
        );
      })}
      {!list.length && <div className="px-2 py-3 text-center text-xs text-fg-faint">No people found</div>}
      {!single && teams.length > 0 && (
        <>
          <div className="menu-label">Teams</div>
          {teams.map((g) => {
            const ids = g.memberIds.filter((id) => members.some((m) => m.id === id));
            const all = ids.length > 0 && ids.every((id) => value.includes(id));
            return (
              <button
                key={g.id}
                className="menu-item"
                data-team={g.handle}
                onClick={() => onChange(all ? value.filter((v) => !ids.includes(v)) : [...new Set([...value, ...ids])])}
                title={all ? 'Remove everyone in this team' : 'Assign everyone in this team'}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold text-white" style={{ background: g.color }}>
                  {g.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="flex-1 truncate">{g.name}</span>
                <span className="text-[11px] text-fg-faint">{ids.length}</span>
                {all && <Check size={14} className="text-primary" />}
              </button>
            );
          })}
        </>
      )}
      {value.length > 0 && !single && (
        <>
          <div className="menu-sep" />
          <button className="menu-item text-fg-muted" onClick={() => onChange([])}>
            <X size={14} /> Remove all
          </button>
        </>
      )}
    </div>
  );
}

/* ----------------------------- Tags ----------------------------- */

export function TagMenu({ value, onChange }: { value: Tag[]; onChange: (tags: Tag[]) => void }) {
  const wd = useWorkspace();
  const [q, setQ] = useState('');
  if (!wd) return null;
  const list = wd.tags.filter((t) => t.name.includes(q.toLowerCase()));
  const exact = wd.tags.some((t) => t.name === q.trim().toLowerCase());
  const toggle = (t: Tag) => onChange(value.some((v) => v.id === t.id) ? value.filter((v) => v.id !== t.id) : [...value, t]);
  const createTag = async () => {
    try {
      const tag = await api.post<Tag>('/tags', {
        workspaceId: wd.ws.id,
        name: q.trim(),
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      onChange([...value, tag]);
      setQ('');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="menu w-[240px]">
      <SearchInput value={q} onChange={setQ} placeholder="Search or create tag…" />
      {list.map((t) => {
        const on = value.some((v) => v.id === t.id);
        return (
          <button key={t.id} className="menu-item" onClick={() => toggle(t)}>
            <TagChip name={t.name} color={t.color} />
            <span className="flex-1" />
            {on && <Check size={14} className="text-primary" />}
          </button>
        );
      })}
      {q.trim() && !exact && (
        <button className="menu-item text-primary" onClick={createTag}>
          <Plus size={14} /> Create tag “{q.trim().toLowerCase()}”
        </button>
      )}
      {!list.length && !q && <div className="px-2 py-3 text-center text-xs text-fg-faint">No tags yet</div>}
    </div>
  );
}

/* ----------------------------- List (location) picker ----------------------------- */

export function ListPicker({ value, onChange, title = 'Choose a List' }: { value?: string; onChange: (listId: string) => void; title?: string }) {
  const wd = useWorkspace();
  const [q, setQ] = useState('');
  if (!wd) return null;
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const Row = ({ id, name, color, depth }: { id: string; name: string; color?: string | null; depth: number }) => (
    <button className="menu-item" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => onChange(id)} data-active={value === id || undefined}>
      <ListIcon size={13} style={{ color: color || undefined }} className={color ? '' : 'text-fg-faint'} />
      <span className="flex-1 truncate">{name}</span>
      {value === id && <Check size={14} className="text-primary" />}
    </button>
  );
  return (
    <div className="menu w-[270px]">
      <SearchInput value={q} onChange={setQ} placeholder="Search lists…" />
      <div className="menu-label">{title}</div>
      {wd.spaces.map((s) => {
        const folders = s.folders.map((f) => ({ ...f, lists: f.lists.filter((l) => match(l.name) || match(f.name) || match(s.name)) })).filter((f) => f.lists.length);
        const lists = s.lists.filter((l) => match(l.name) || match(s.name));
        if (!folders.length && !lists.length) return null;
        return (
          <div key={s.id} className="mb-1">
            <div className="flex items-center gap-2 px-2 py-1 text-xs font-semibold text-fg-muted">
              <SpaceIcon name={s.name} color={s.color} size={16} />
              {s.name}
            </div>
            {folders.map((f) => (
              <div key={f.id}>
                <div className="flex items-center gap-1.5 py-1 pl-6 text-xs text-fg-muted">
                  <FolderIcon size={12} /> {f.name}
                </div>
                {f.lists.map((l) => (
                  <Row key={l.id} id={l.id} name={l.name} color={l.color} depth={2} />
                ))}
              </div>
            ))}
            {lists.map((l) => (
              <Row key={l.id} id={l.id} name={l.name} color={l.color} depth={1} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/* ----------------------------- Custom fields ----------------------------- */

export function fieldDisplay(field: CustomField, value: unknown): ReactNode {
  if (value === undefined || value === null || value === '') return null;
  const opts = field.config.options ?? [];
  switch (field.type) {
    case 'dropdown': {
      const o = opts.find((x) => x.id === value);
      return o ? <OptionChip option={o} /> : null;
    }
    case 'labels': {
      const ids = Array.isArray(value) ? value : [];
      const chosen = opts.filter((o) => ids.includes(o.id));
      return chosen.length ? (
        <span className="flex flex-wrap gap-1">
          {chosen.map((o) => (
            <OptionChip key={o.id} option={o} small />
          ))}
        </span>
      ) : null;
    }
    case 'checkbox':
      return value ? <Check size={15} className="text-[#00B884]" strokeWidth={3} /> : null;
    case 'currency':
      return formatMoney(Number(value), field.config.currency || 'USD');
    case 'date':
      return format(new Date(String(value)), 'MMM d, yyyy');
    case 'rating': {
      const max = field.config.max ?? 5;
      return (
        <span className="flex">
          {Array.from({ length: max }, (_, i) => (
            <Star key={i} size={13} className={i < Number(value) ? 'fill-[#F8AE00] text-[#F8AE00]' : 'text-line-strong'} />
          ))}
        </span>
      );
    }
    case 'progress':
      return (
        <span className="flex w-full items-center gap-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover">
            <span className="block h-full rounded-full bg-[#00B884]" style={{ width: `${Number(value)}%` }} />
          </span>
          <span className="text-xs text-fg-muted">{Number(value)}%</span>
        </span>
      );
    case 'people': {
      const wd = getWorkspaceData();
      const users = (Array.isArray(value) ? value : []).map((id) => wd?.memberMap.get(String(id))).filter(Boolean) as Member[];
      return users.length ? <AvatarGroup users={users} size="xs" max={4} /> : null;
    }
    case 'phone':
      return (
        <a href={`tel:${String(value).replace(/[^\d+]/g, '')}`} className="truncate text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {String(value)}
        </a>
      );
    case 'location': {
      const g = locationValue(value);
      if (!g) return null;
      const query = g.lat !== undefined ? `${g.lat},${g.lng}` : g.address;
      return (
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
          target="_blank"
          rel="noreferrer"
          title={g.address}
          className="flex min-w-0 items-center gap-1 truncate hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          <MapPin size={12} className={cn('shrink-0', g.lat !== undefined ? 'text-[#E44C4C]' : 'text-fg-faint')} /> <span className="truncate">{g.address}</span>
        </a>
      );
    }
    case 'relationship': {
      const items = (Array.isArray(value) ? value : []) as { id: string; name: string }[];
      return items.length ? (
        <span className="flex min-w-0 flex-wrap gap-1">
          {items.map((t) => (
            <span key={t.id} className="max-w-[160px] truncate rounded border border-line bg-surface px-1.5 text-[11px]">
              {t.name}
            </span>
          ))}
        </span>
      ) : null;
    }
    case 'voting': {
      const n = Array.isArray(value) ? value.length : 0;
      return n ? <span className="text-xs font-medium">👍 {n}</span> : null;
    }
    case 'url':
      return (
        <a href={String(value)} target="_blank" rel="noreferrer" className="truncate text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {String(value).replace(/^https?:\/\//, '')}
        </a>
      );
    default:
      return <span className="truncate">{String(value)}</span>;
  }
}

function OptionChip({ option, small }: { option: FieldOption; small?: boolean }) {
  return (
    <span
      className={cn('inline-flex items-center rounded font-medium text-white', small ? 'h-5 px-1.5 text-[11px]' : 'h-6 px-2 text-xs')}
      style={{ background: option.color }}
    >
      {option.name}
    </span>
  );
}

export function FieldEditor({ field, value, onChange, close }: { field: CustomField; value: unknown; onChange: (v: unknown) => void; close: () => void }) {
  const [text, setText] = useState(value === undefined || value === null ? '' : fieldText(value));
  const opts = field.config.options ?? [];
  const commitText = () => {
    if (['number', 'currency', 'progress'].includes(field.type)) {
      const n = text.trim() === '' ? null : Number(text);
      if (n !== null && isNaN(n)) return toast.error('Please enter a number');
      onChange(field.type === 'progress' && n !== null ? Math.max(0, Math.min(100, n)) : n);
    } else onChange(text.trim() || null);
    close();
  };
  switch (field.type) {
    case 'dropdown':
      return (
        <div className="menu w-[220px]">
          {opts.map((o) => (
            <button key={o.id} className="menu-item" onClick={() => (onChange(o.id), close())}>
              <OptionChip option={o} />
              <span className="flex-1" />
              {value === o.id && <Check size={14} className="text-primary" />}
            </button>
          ))}
          <div className="menu-sep" />
          <button className="menu-item text-fg-muted" onClick={() => (onChange(null), close())}>
            <X size={14} /> Clear
          </button>
        </div>
      );
    case 'labels': {
      const ids: string[] = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="menu w-[220px]">
          {opts.map((o) => {
            const on = ids.includes(o.id);
            return (
              <button key={o.id} className="menu-item" onClick={() => onChange(on ? ids.filter((x) => x !== o.id) : [...ids, o.id])}>
                <OptionChip option={o} small />
                <span className="flex-1" />
                {on && <Check size={14} className="text-primary" />}
              </button>
            );
          })}
        </div>
      );
    }
    case 'date':
      return <DatePicker value={value as string | null} onChange={(v) => (onChange(v), close())} />;
    case 'rating': {
      const max = field.config.max ?? 5;
      return (
        <div className="menu flex w-auto min-w-0 items-center gap-1 p-2">
          {Array.from({ length: max }, (_, i) => (
            <button key={i} onClick={() => (onChange(Number(value) === i + 1 ? null : i + 1), close())}>
              <Star size={20} className={i < Number(value ?? 0) ? 'fill-[#F8AE00] text-[#F8AE00]' : 'text-line-strong hover:text-[#F8AE00]'} />
            </button>
          ))}
        </div>
      );
    }
    case 'checkbox':
    case 'voting':
    case 'formula':
      // Toggled inline / computed (see FieldControl); never opened in a popover.
      return null;
    case 'people': {
      const wd = getWorkspaceData();
      return <AssigneeMenu title={field.name} members={wd?.members ?? []} value={Array.isArray(value) ? (value as string[]) : []} onChange={(ids) => onChange(ids.length ? ids : null)} />;
    }
    case 'location':
      return <LocationEditor value={value} onChange={onChange} close={close} />;
    case 'relationship':
      return <RelationshipEditor value={(Array.isArray(value) ? value : []) as { id: string; name: string }[]} onChange={onChange} />;
    default:
      return (
        <div className="menu w-[240px] p-2">
          <input
            autoFocus
            className="input"
            type={['number', 'currency', 'progress'].includes(field.type) ? 'number' : 'text'}
            value={text}
            placeholder={field.type === 'progress' ? '0–100' : `Enter ${field.name.toLowerCase()}…`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commitText()}
          />
          <div className="mt-2 flex justify-end gap-1.5">
            <button className="btn btn-ghost btn-sm" onClick={close}>
              Cancel
            </button>
            <button className="btn btn-primary btn-sm" onClick={commitText}>
              Save
            </button>
          </div>
        </div>
      );
  }
}

/** Generic "chevron menu" header used by several pickers. */
export function MenuHeader({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-fg-muted">
      {children}
      <ChevronRight size={12} />
    </div>
  );
}

export function useMembers() {
  const wd = useWorkspace();
  return useMemo(() => wd?.members ?? [], [wd]);
}

function RelationshipEditor({ value, onChange }: { value: { id: string; name: string }[]; onChange: (v: unknown) => void }) {
  const wd = useWorkspace();
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['search', wd?.ws.id, q, 'rel'],
    queryFn: () => api.get<{ tasks: { id: string; name: string; seq: number }[] }>(`/search?workspaceId=${wd!.ws.id}&q=${encodeURIComponent(q)}`),
    enabled: !!wd && q.trim().length > 0,
  });
  return (
    <div className="menu w-[300px]">
      {value.map((t) => (
        <div key={t.id} className="menu-item">
          <span className="flex-1 truncate">{t.name}</span>
          <button className="text-fg-faint hover:text-[#E44C4C]" onClick={() => onChange(value.filter((x) => x.id !== t.id).length ? value.filter((x) => x.id !== t.id) : null)}>
            <X size={13} />
          </button>
        </div>
      ))}
      {value.length > 0 && <div className="menu-sep" />}
      <input autoFocus className="input mb-1" placeholder="Search tasks to link…" value={q} onChange={(e) => setQ(e.target.value)} />
      {(data?.tasks ?? [])
        .filter((t) => !value.some((v) => v.id === t.id))
        .map((t) => (
          <button key={t.id} className="menu-item" onClick={() => onChange([...value, { id: t.id, name: t.name }])}>
            <span className="flex-1 truncate">{t.name}</span>
            <span className="font-mono text-[11px] text-fg-faint">#{t.seq}</span>
          </button>
        ))}
    </div>
  );
}

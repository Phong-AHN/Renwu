import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Calendar, CheckCircle2, Circle, Flag, Paperclip } from 'lucide-react';
import { RichView } from '../components/editor/RichEditor';
import { Logo, StatusPill } from '../components/ui/misc';
import { PRIORITIES, cn, dueLabel, formatBytes, fullDate } from '../lib/utils';
import { Avatar } from '../components/ui/Avatar';
import { filterTasks, groupTasks, sortTasks, type ViewContext } from '../lib/taskView';
import type { CustomField, GroupBy, List, Member, Status, Tag, Task, ViewConfig } from '../lib/types';

/* Read-only pages for public share links (no sign-in). */

async function fetchPublic<T>(path: string): Promise<T | null> {
  const r = await fetch(`/api/public/${path}`);
  return r.ok ? r.json() : null;
}

function Shell({ children, workspace, wide }: { children: React.ReactNode; workspace?: string; wide?: boolean }) {
  return (
    <div className="min-h-screen bg-app">
      <header className="flex h-12 items-center gap-2 border-b border-line bg-surface px-5">
        <Logo size={22} />
        <span className="text-[14px] font-bold">Renwu</span>
        {workspace && <span className="text-[13px] text-fg-muted">· {workspace}</span>}
        <div className="flex-1" />
        <span className="rounded-md bg-hover px-2 py-0.5 text-[11px] text-fg-muted">Read-only</span>
      </header>
      <main className={cn('mx-auto px-6 py-10', wide ? 'max-w-[1400px]' : 'max-w-[860px]')}>{children}</main>
    </div>
  );
}

function NotShared() {
  return (
    <Shell>
      <div className="py-24 text-center">
        <h1 className="text-[20px] font-bold">This link isn’t available</h1>
        <p className="mt-1 text-[13px] text-fg-muted">It may have been turned off by its owner.</p>
      </div>
    </Shell>
  );
}

interface PublicPage {
  id: string;
  title: string;
  content: string;
  icon: string | null;
  pages: PublicPage[];
}

export function PublicDoc() {
  const { token } = useParams();
  const [data, setData] = useState<(PublicPage & { workspace: string; updatedAt: string }) | null | undefined>(undefined);
  const [page, setPage] = useState<PublicPage | null>(null);
  useEffect(() => {
    fetchPublic<PublicPage & { workspace: string; updatedAt: string }>(`docs/${token}`).then(setData);
  }, [token]);
  useEffect(() => {
    if (data) document.title = `${data.title || 'Untitled'} · Renwu`;
  }, [data]);
  if (data === undefined) return <Shell>{null}</Shell>;
  if (!data) return <NotShared />;
  const current = page ?? data;
  const Tree = ({ pages, depth }: { pages: PublicPage[]; depth: number }) => (
    <>
      {pages.map((p) => (
        <div key={p.id}>
          <button onClick={() => setPage(p)} className={cn('block w-full truncate rounded-md px-2 py-1 text-left text-[13px]', current.id === p.id ? 'bg-active font-medium text-primary' : 'hover:bg-hover')} style={{ paddingLeft: 8 + depth * 12 }}>
            {p.icon ?? '📄'} {p.title || 'Untitled'}
          </button>
          <Tree pages={p.pages} depth={depth + 1} />
        </div>
      ))}
    </>
  );
  return (
    <Shell workspace={data.workspace}>
      <div className="flex gap-8">
        {data.pages.length > 0 && (
          <nav className="hidden w-[200px] shrink-0 md:block">
            <button onClick={() => setPage(null)} className={cn('block w-full truncate rounded-md px-2 py-1 text-left text-[13px]', !page ? 'bg-active font-medium text-primary' : 'hover:bg-hover')}>
              {data.icon ?? '📄'} {data.title || 'Untitled'}
            </button>
            <Tree pages={data.pages} depth={1} />
          </nav>
        )}
        <article className="min-w-0 flex-1">
          <div className="mb-2 text-[40px]">{current.icon ?? '📄'}</div>
          <h1 className="mb-2 text-[34px] leading-tight font-bold">{current.title || 'Untitled'}</h1>
          <p className="mb-8 text-xs text-fg-faint">Last updated {fullDate(data.updatedAt)}</p>
          <RichView html={current.content} className="text-[15px]" />
        </article>
      </div>
    </Shell>
  );
}

interface PublicTaskData {
  id: string;
  name: string;
  description: string;
  status: { name: string; color: string; type: string };
  priority: number | null;
  startDate: string | null;
  dueDate: string | null;
  list: string;
  workspace: string;
  assignees: { name: string; color: string }[];
  tags: { name: string; color: string }[];
  subtasks: { name: string; status: { name: string; color: string; type: string } }[];
  checklists: { name: string; items: { name: string; resolved: boolean }[] }[];
  attachments: { name: string; url: string; size: number; mimeType: string }[];
}

export function PublicTask() {
  const { token } = useParams();
  const [t, setT] = useState<PublicTaskData | null | undefined>(undefined);
  useEffect(() => {
    fetchPublic<PublicTaskData>(`tasks/${token}`).then(setT);
  }, [token]);
  useEffect(() => {
    if (t) document.title = `${t.name} · Renwu`;
  }, [t]);
  if (t === undefined) return <Shell>{null}</Shell>;
  if (!t) return <NotShared />;
  const prio = PRIORITIES.find((p) => p.value === t.priority);
  const done = (type: string) => type === 'done' || type === 'closed';
  return (
    <Shell workspace={t.workspace}>
      <div className="mb-1 font-mono text-xs text-fg-faint">
        {t.id} · {t.list}
      </div>
      <h1 className="mb-4 text-[28px] leading-tight font-bold">{t.name}</h1>
      <div className="mb-6 flex flex-wrap items-center gap-3 text-[13px]">
        <StatusPill name={t.status.name} color={t.status.color} />
        {prio && (
          <span className="flex items-center gap-1">
            <Flag size={13} style={{ color: prio.color }} fill={prio.color} /> {prio.label}
          </span>
        )}
        {(t.startDate || t.dueDate) && (
          <span className="flex items-center gap-1 text-fg-muted">
            <Calendar size={13} /> {t.startDate ? new Date(t.startDate).toLocaleDateString() : ''}
            {t.startDate && t.dueDate ? ' → ' : ''}
            {t.dueDate ? new Date(t.dueDate).toLocaleDateString() : ''}
          </span>
        )}
        {t.assignees.map((a) => (
          <span key={a.name} className="flex items-center gap-1 text-fg-muted">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.color }} /> {a.name}
          </span>
        ))}
        {t.tags.map((g) => (
          <span key={g.name} className="rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ background: `${g.color}22`, color: g.color }}>
            {g.name}
          </span>
        ))}
      </div>
      {t.description && <RichView html={t.description} className="mb-8 text-[15px]" />}
      {t.subtasks.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-[15px] font-semibold">Subtasks</h2>
          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            {t.subtasks.map((s, i) => (
              <div key={i} className="flex items-center gap-2 border-b border-line px-3 py-2 text-[13px] last:border-b-0">
                {done(s.status.type) ? <CheckCircle2 size={14} className="text-[#00B884]" /> : <Circle size={14} style={{ color: s.status.color }} />}
                <span className={cn('flex-1', done(s.status.type) && 'text-fg-muted line-through')}>{s.name}</span>
                <span className="text-[11px] text-fg-faint uppercase">{s.status.name}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {t.checklists.map((c, i) => (
        <section key={i} className="mb-6">
          <h2 className="mb-2 text-[15px] font-semibold">{c.name}</h2>
          {c.items.map((it, j) => (
            <div key={j} className="flex items-center gap-2 py-1 text-[13px]">
              {it.resolved ? <CheckCircle2 size={14} className="text-[#00B884]" /> : <Circle size={14} className="text-fg-faint" />}
              <span className={cn(it.resolved && 'text-fg-muted line-through')}>{it.name}</span>
            </div>
          ))}
        </section>
      ))}
      {t.attachments.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-semibold">Attachments</h2>
          {t.attachments.map((a, i) => (
            <a key={i} href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1 text-[13px] text-primary hover:underline">
              <Paperclip size={13} /> {a.name} <span className="text-xs text-fg-faint">{formatBytes(a.size)}</span>
            </a>
          ))}
        </section>
      )}
    </Shell>
  );
}

interface PublicFormField {
  key: string;
  label: string;
  required?: boolean;
  help?: string;
  type: string;
  options?: { id: string; name: string; color: string }[];
}

export function PublicForm() {
  const { token } = useParams();
  const [def, setDef] = useState<{ title: string; description: string; workspace: string; fields: PublicFormField[] } | null | undefined>(undefined);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [error, setError] = useState('');
  useEffect(() => {
    fetchPublic<{ title: string; description: string; workspace: string; fields: PublicFormField[] }>(`forms/${token}`).then(setDef);
  }, [token]);
  if (def === undefined) return <Shell>{null}</Shell>;
  if (!def) return <NotShared />;
  const set = (k: string, v: unknown) => setAnswers((a) => ({ ...a, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError('');
    const r = await fetch(`/api/public/forms/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers }) });
    if (r.ok) setState('done');
    else {
      setError((await r.json().catch(() => null))?.error ?? 'Something went wrong');
      setState('idle');
    }
  };
  if (state === 'done')
    return (
      <Shell workspace={def.workspace}>
        <div className="card mx-auto max-w-[560px] p-10 text-center">
          <CheckCircle2 size={40} className="mx-auto mb-3 text-[#00B884]" />
          <h1 className="text-[20px] font-bold">Thanks — your response was sent</h1>
          <button className="btn btn-secondary mt-5" onClick={() => (setAnswers({}), setState('idle'))}>
            Send another response
          </button>
        </div>
      </Shell>
    );
  const input = (f: PublicFormField) => {
    const v = answers[f.key];
    switch (f.type) {
      case 'description':
        return <textarea className="input min-h-[110px] py-2" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
      case 'dueDate':
      case 'date':
        return <input type="date" className="input" required={f.required} value={String(v ?? '').slice(0, 10)} onChange={(e) => set(f.key, e.target.value ? new Date(e.target.value + 'T17:00').toISOString() : '')} />;
      case 'priority':
        return (
          <select className="input" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value ? Number(e.target.value) : null)}>
            <option value="">—</option>
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        );
      case 'dropdown':
        return (
          <select className="input" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value || null)}>
            <option value="">—</option>
            {(f.options ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        );
      case 'checkbox':
        return (
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" className="h-4 w-4 accent-[#7b68ee]" checked={!!v} onChange={(e) => set(f.key, e.target.checked || null)} /> Yes
          </label>
        );
      case 'number':
      case 'currency':
      case 'rating':
        return <input type="number" className="input" required={f.required} value={v === undefined || v === null ? '' : String(v)} onChange={(e) => set(f.key, e.target.value === '' ? null : Number(e.target.value))} />;
      case 'email':
        return <input type="email" className="input" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
      case 'url':
        return <input type="url" className="input" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
      default:
        return <input className="input" required={f.required} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />;
    }
  };
  return (
    <Shell workspace={def.workspace}>
      <form onSubmit={submit} className="mx-auto max-w-[620px] space-y-4">
        <div className="card p-6">
          <h1 className="text-[24px] font-bold">{def.title || 'Form'}</h1>
          {def.description && <p className="mt-2 text-[14px] whitespace-pre-wrap text-fg-muted">{def.description}</p>}
        </div>
        {def.fields.map((f) => (
          <div key={f.key} className="card space-y-2 p-5">
            <label className="block text-[14px] font-semibold">
              {f.label}
              {(f.required || f.key === 'name') && <span className="text-[#E44C4C]"> *</span>}
            </label>
            {f.help && <p className="text-xs text-fg-muted">{f.help}</p>}
            {input(f)}
          </div>
        ))}
        {error && <div className="rounded-lg bg-[#E44C4C]/10 p-3 text-[13px] text-[#c03030]">{error}</div>}
        <button className="btn btn-primary h-10 px-6" disabled={state === 'sending'}>
          {state === 'sending' ? 'Sending…' : 'Submit'}
        </button>
      </form>
    </Shell>
  );
}

/* ----------------------------- Public view ----------------------------- */

interface PublicViewData {
  name: string;
  type: string;
  place: string;
  workspace: string;
  prefix: string;
  config: Partial<ViewConfig>;
  statuses: Status[];
  lists: List[];
  fields: CustomField[];
  tasks: (Task & { subtaskCount: number })[];
}

export function PublicViewPage() {
  const { token } = useParams();
  const [d, setD] = useState<PublicViewData | null | undefined>(undefined);
  const [search, setSearch] = useState('');
  useEffect(() => {
    fetchPublic<PublicViewData>(`views/${token}`).then(setD);
  }, [token]);
  useEffect(() => {
    if (d) document.title = `${d.name} · ${d.place} · Renwu`;
  }, [d]);
  const groups = useMemo(() => {
    if (!d) return [];
    const members = [...new Map(d.tasks.flatMap((t) => t.assignees).map((u) => [u.id, u])).values()] as Member[];
    const tags = [...new Map(d.tasks.flatMap((t) => t.tags).map((x) => [x.id, x])).values()] as Tag[];
    const ctx: ViewContext = { userId: '', search, statuses: d.statuses, members, tags, lists: d.lists, fields: d.fields };
    const config = { filters: [], filterMatch: 'all', showClosed: true, groupBy: 'status', sort: null, ...d.config } as ViewConfig;
    const pool = config.subtasks === 'separate' ? d.tasks : d.tasks.filter((t) => !t.parentId);
    const shown = sortTasks(filterTasks(pool, config, ctx), config.sort, config.sort2, d.fields);
    const by: GroupBy = d.type === 'board' && (!config.groupBy || config.groupBy === 'none') ? 'status' : (config.groupBy ?? 'status');
    return groupTasks(shown, by, ctx, { includeEmpty: d.type === 'board' && by === 'status' }).filter((g) => g.tasks.length || d.type === 'board');
  }, [d, search]);
  if (d === undefined) return <Shell>{null}</Shell>;
  if (!d) return <NotShared />;
  const count = groups.reduce((n, g) => n + g.tasks.length, 0);
  const id = (t: Task) => `${d.prefix}-${t.seq}`;
  const Meta = ({ t }: { t: PublicViewData['tasks'][number] }) => {
    const prio = PRIORITIES.find((p) => p.value === t.priority);
    return (
      <span className="flex shrink-0 items-center gap-2 text-[12px] text-fg-muted">
        {t.tags.slice(0, 3).map((x) => (
          <span key={x.id} className="rounded px-1.5 py-px text-[11px] font-medium" style={{ background: `${x.color}22`, color: x.color }}>
            {x.name}
          </span>
        ))}
        {prio && <Flag size={12} style={{ color: prio.color }} fill={prio.color} />}
        {t.dueDate && (
          <span className="flex items-center gap-1">
            <Calendar size={12} /> {dueLabel(t.dueDate)}
          </span>
        )}
        <span className="flex -space-x-1">
          {t.assignees.slice(0, 3).map((u) => (
            <Avatar key={u.id} user={u} size="xs" />
          ))}
        </span>
      </span>
    );
  };
  return (
    <Shell workspace={d.workspace} wide={d.type === 'board'}>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <div className="text-[12px] text-fg-faint">{d.place}</div>
          <h1 className="text-[26px] leading-tight font-bold">{d.name}</h1>
          <div className="mt-1 text-[13px] text-fg-muted" data-testid="public-count">
            {count} task{count === 1 ? '' : 's'}
          </div>
        </div>
        <input className="input h-9 w-[240px]" placeholder="Search tasks…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {d.type === 'board' ? (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {groups.map((g) => (
            <div key={g.key} className="w-[280px] shrink-0 rounded-xl bg-subtle p-2" data-group={g.label}>
              <div className="mb-2 flex items-center gap-2 px-1">
                <StatusPill name={g.label} color={g.color} /> <span className="text-xs text-fg-faint">{g.tasks.length}</span>
              </div>
              <div className="space-y-2">
                {g.tasks.map((t) => (
                  <div key={t.id} className="rounded-lg border border-line bg-surface p-2.5" data-public-task={t.name}>
                    <div className="mb-1 font-mono text-[10px] text-fg-faint">{id(t)}</div>
                    <div className="text-[13px] font-medium">{t.name}</div>
                    <div className="mt-2">
                      <Meta t={t as PublicViewData['tasks'][number]} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.key} data-group={g.label}>
              <div className="mb-1.5 flex items-center gap-2">
                {g.kind === 'status' ? <StatusPill name={g.label} color={g.color} /> : <span className="text-[12px] font-semibold uppercase" style={{ color: g.color }}>{g.label}</span>}
                <span className="text-xs text-fg-faint">{g.tasks.length}</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-line bg-surface">
                {g.tasks.map((t) => (
                  <div key={t.id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0" data-public-task={t.name}>
                    {t.status.type === 'done' || t.status.type === 'closed' ? <CheckCircle2 size={15} className="shrink-0 text-[#00B884]" /> : <Circle size={15} className="shrink-0" style={{ color: t.status.color }} />}
                    <span className="w-[70px] shrink-0 font-mono text-[11px] text-fg-faint">{id(t)}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{t.name}</span>
                    <Meta t={t as PublicViewData['tasks'][number]} />
                  </div>
                ))}
              </div>
            </section>
          ))}
          {!count && <div className="py-16 text-center text-[13px] text-fg-muted">No tasks to show.</div>}
        </div>
      )}
    </Shell>
  );
}

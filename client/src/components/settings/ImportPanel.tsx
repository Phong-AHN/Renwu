import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useUI } from '../../store/ui';
import { cn, timeAgo } from '../../lib/utils';
import { ProgressBar } from '../ui/misc';
import { confirmDialog } from '../ui/Modal';

export interface ImportJob {
  id: string;
  source: string;
  externalId: string;
  externalName: string;
  workspaceId: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  progress: number;
  stats: Record<string, number>;
  log: { t: string; level: 'info' | 'warn' | 'error'; msg: string }[];
  options: Record<string, boolean>;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface Team {
  id: string;
  name: string;
  color: string | null;
  members: number;
}

const OPTIONS: { key: string; label: string; hint: string }[] = [
  { key: 'comments', label: 'Comments & replies', hint: 'With reactions and @mentions' },
  { key: 'attachments', label: 'Attachments', hint: 'Files are downloaded (up to 50 MB each)' },
  { key: 'timeEntries', label: 'Time tracking', hint: 'Everyone’s entries if you are a ClickUp admin' },
  { key: 'docs', label: 'Docs', hint: 'Including nested pages' },
  { key: 'goals', label: 'Goals', hint: 'With their targets' },
  { key: 'chat', label: 'Chat', hint: 'Public channels only — DMs stay private' },
  { key: 'archived', label: 'Archived items', hint: 'Archived Spaces, Lists and tasks' },
];

const STAT_LABELS: [string, string][] = [
  ['members', 'Members'],
  ['spaces', 'Spaces'],
  ['lists', 'Lists'],
  ['tasks', 'Tasks'],
  ['subtasks', 'Subtasks'],
  ['comments', 'Comments'],
  ['files', 'Files'],
  ['timeEntries', 'Time entries'],
  ['docs', 'Docs'],
  ['goals', 'Goals'],
  ['messages', 'Chat messages'],
  ['warnings', 'Warnings'],
];

export function ImportPanel() {
  const { data: jobs } = useQuery({ queryKey: ['imports'], queryFn: () => api.get<ImportJob[]>('/imports') });
  const [viewing, setViewing] = useState<string | null>(null);
  const active = jobs?.find((j) => j.status === 'pending' || j.status === 'running');
  // Stick to a running job so its summary stays on screen after it finishes.
  useEffect(() => {
    if (active) setViewing(active.id);
  }, [active?.id]);

  return (
    <div className="space-y-6">
      {viewing ? <JobView jobId={viewing} onBack={() => setViewing(null)} /> : <ClickUpWizard />}
      {!!jobs?.length && (
        <div className="card overflow-hidden">
          <div className="border-b border-line px-4 py-3 text-[13px] font-semibold">Import history</div>
          {jobs.map((j) => (
            <div key={j.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
              <StatusBadge status={j.status} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">ClickUp · {j.externalName}</div>
                <div className="text-xs text-fg-muted">
                  {format(new Date(j.createdAt), 'MMM d, yyyy HH:mm')} · {(j.stats.tasks ?? 0) + (j.stats.subtasks ?? 0)} tasks
                </div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setViewing(j.id)}>
                Details
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: ImportJob['status'] }) {
  const map = {
    pending: ['Queued', 'bg-hover text-fg-muted'],
    running: ['Running', 'bg-primary-soft text-primary'],
    completed: ['Completed', 'bg-[#00B884]/15 text-[#008a63]'],
    failed: ['Failed', 'bg-[#E44C4C]/15 text-[#c03030]'],
    cancelled: ['Cancelled', 'bg-hover text-fg-muted'],
  } as const;
  const [label, cls] = map[status];
  return <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold', cls)}>{label}</span>;
}

function ClickUpWizard() {
  const [token, setToken] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [account, setAccount] = useState<{ user: { username: string | null; email: string | null }; teams: Team[] } | null>(null);
  const [teamId, setTeamId] = useState('');
  const [options, setOptions] = useState<Record<string, boolean>>(() => Object.fromEntries(OPTIONS.map((o) => [o.key, true])));

  const connect = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ user: { username: string | null; email: string | null }; teams: Team[] }>('/imports/clickup/connect', { token });
      if (!res.teams.length) return toast.error('This token has no ClickUp Workspaces');
      setAccount(res);
      setTeamId(res.teams[0].id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    try {
      await api.post<ImportJob>('/imports/clickup', { token, teamId, options });
      setToken('');
      setAccount(null);
      await queryClient.invalidateQueries({ queryKey: ['imports'] });
      toast.success('Import started — you can leave this page, it keeps running');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line bg-subtle px-5 py-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#8930FD] to-[#49CCF9] text-lg font-black text-white">C</span>
        <div className="flex-1">
          <div className="text-[15px] font-semibold">Import from ClickUp</div>
          <div className="text-xs text-fg-muted">Copies a whole ClickUp Workspace into a new Renwu workspace.</div>
        </div>
        <ArrowRight size={16} className="text-fg-faint" />
        <span className="text-[13px] font-semibold">Renwu</span>
      </div>

      {!account ? (
        <div className="space-y-4 p-5">
          <ol className="list-decimal space-y-1 pl-5 text-[13px] text-fg-muted">
            <li>
              In ClickUp, click your avatar → <b className="text-fg">Settings</b> → <b className="text-fg">Apps</b>.
            </li>
            <li>
              Under <b className="text-fg">API Token</b>, click <b className="text-fg">Generate</b> (or copy the existing one). It starts with <code className="rounded bg-hover px-1">pk_</code>.
            </li>
            <li>Paste it below. You can regenerate it in ClickUp afterwards to revoke it.</li>
          </ol>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <KeyRound size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-fg-faint" />
              <input
                className="input h-10 pr-9 pl-8 font-mono"
                type={show ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                placeholder="pk_..."
                value={token}
                onChange={(e) => setToken(e.target.value.trim())}
                onKeyDown={(e) => e.key === 'Enter' && token && connect()}
              />
              <button className="absolute top-1/2 right-2 -translate-y-1/2 text-fg-faint hover:text-fg" onClick={() => setShow(!show)} type="button">
                {show ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <button className="btn btn-primary h-10" disabled={!token || busy} onClick={connect}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null} Connect
            </button>
          </div>
          <p className="flex items-start gap-2 text-xs text-fg-faint">
            <ShieldCheck size={14} className="mt-px shrink-0 text-[#00B884]" />
            The token is only used to read your ClickUp data. It is encrypted while the import runs and deleted as soon as it finishes.
          </p>
        </div>
      ) : (
        <div className="space-y-5 p-5">
          <div className="text-[13px] text-fg-muted">
            Connected as <b className="text-fg">{account.user.username ?? account.user.email}</b>
            {account.user.email && account.user.username ? ` (${account.user.email})` : ''} ·{' '}
            <button className="text-primary hover:underline" onClick={() => setAccount(null)}>
              use another token
            </button>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold text-fg-muted">ClickUp Workspace to import</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {account.teams.map((t) => (
                <label
                  key={t.id}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-lg border p-3', teamId === t.id ? 'border-primary bg-primary-soft/50' : 'border-line hover:bg-hover')}
                >
                  <input type="radio" className="accent-[#7b68ee]" checked={teamId === t.id} onChange={() => setTeamId(t.id)} />
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ background: t.color || '#7B68EE' }}>
                    {t.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold">{t.name}</span>
                    <span className="block text-xs text-fg-muted">{t.members} members</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold text-fg-muted">Include</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-start gap-2.5 rounded-lg border border-line p-2.5 opacity-80">
                <input type="checkbox" checked disabled className="mt-0.5 accent-[#7b68ee]" />
                <span>
                  <span className="block text-[13px] font-medium">Spaces, Lists & tasks</span>
                  <span className="block text-[11px] text-fg-faint">Statuses, subtasks, checklists, tags, custom fields, dependencies</span>
                </span>
              </label>
              {OPTIONS.map((o) => (
                <label key={o.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line p-2.5 hover:bg-hover">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-[#7b68ee]"
                    checked={options[o.key]}
                    onChange={(e) => setOptions((x) => ({ ...x, [o.key]: e.target.checked }))}
                  />
                  <span>
                    <span className="block text-[13px] font-medium">{o.label}</span>
                    <span className="block text-[11px] text-fg-faint">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1.5 rounded-lg bg-[#F8AE00]/10 p-3 text-xs text-[#8a6100] dark:text-[#f3c969]">
            <p className="flex gap-2">
              <AlertTriangle size={14} className="mt-px shrink-0" />
              <span>
                A <b>new</b> workspace is created; nothing in your existing workspaces changes.
              </span>
            </p>
            <p className="pl-6">Private Spaces become visible to everyone you give access to in the new workspace.</p>
            <p className="pl-6">
              ClickUp allows ~100 requests/minute on Free–Business plans (about 2–3 per task), so big workspaces can take a while. You can close this page — it keeps running.
            </p>
            <p className="pl-6">Teammates are created without passwords; give them access later from Settings → People.</p>
          </div>
          <div className="flex justify-end">
            <button className="btn btn-primary h-10 px-5" disabled={!teamId || busy} onClick={start}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null} Start import
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function JobView({ jobId, onBack }: { jobId: string; onBack: () => void }) {
  const navigate = useNavigate();
  const setWorkspaceId = useUI((s) => s.setWorkspaceId);
  const { data: job } = useQuery({
    queryKey: ['import', jobId],
    queryFn: () => api.get<ImportJob>(`/imports/${jobId}`),
    refetchInterval: (q) => (['pending', 'running'].includes(q.state.data?.status ?? 'pending') ? 3000 : false),
  });
  if (!job) return <div className="card flex h-40 items-center justify-center"><Loader2 className="animate-spin text-fg-faint" /></div>;
  const live = job.status === 'pending' || job.status === 'running';
  const pct = Math.round(job.status === 'completed' ? 100 : job.progress);

  const open = async () => {
    if (!job.workspaceId) return;
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    setWorkspaceId(job.workspaceId);
    navigate('/home');
  };
  const cancel = async () => {
    if (!(await confirmDialog({ title: 'Cancel this import?', message: 'Data copied so far stays in the new workspace (you can delete it from Workspace settings).', confirmText: 'Cancel import', danger: true }))) return;
    try {
      await api.post(`/imports/${job.id}/cancel`);
      queryClient.invalidateQueries({ queryKey: ['import', job.id] });
      queryClient.invalidateQueries({ queryKey: ['imports'] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-5 py-4">
        {live ? (
          <Loader2 size={22} className="animate-spin text-primary" />
        ) : job.status === 'completed' ? (
          <CheckCircle2 size={22} className="text-[#00B884]" />
        ) : (
          <XCircle size={22} className={job.status === 'failed' ? 'text-[#E44C4C]' : 'text-fg-faint'} />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">ClickUp · {job.externalName}</div>
          <div className="text-xs text-fg-muted">
            Started {timeAgo(job.startedAt ?? job.createdAt)}
            {job.finishedAt && ` · finished ${timeAgo(job.finishedAt)}`}
          </div>
        </div>
        <StatusBadge status={job.status} />
      </div>
      <div className="space-y-5 p-5">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[13px]">
            <span className="font-medium">{live ? job.phase || 'Starting…' : job.status === 'completed' ? 'All done' : job.phase}</span>
            <span className="font-semibold tabular-nums">{pct}%</span>
          </div>
          <ProgressBar value={pct / 100} color={job.status === 'failed' ? '#E44C4C' : job.status === 'completed' ? '#00B884' : '#7B68EE'} className="h-2" />
        </div>
        {job.error && <div className="rounded-lg bg-[#E44C4C]/10 p-3 text-[13px] text-[#c03030]">{job.error}</div>}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {STAT_LABELS.map(([k, label]) => (
            <div key={k} className={cn('rounded-lg border border-line p-2.5', k === 'warnings' && job.stats[k] ? 'border-[#F8AE00]/50 bg-[#F8AE00]/5' : '')}>
              <div className="text-[18px] leading-tight font-bold tabular-nums">{(job.stats[k] ?? 0).toLocaleString()}</div>
              <div className="text-[11px] text-fg-muted">{label}</div>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-1.5 text-xs font-semibold text-fg-muted">Activity log</div>
          <div className="max-h-[260px] overflow-y-auto rounded-lg border border-line bg-subtle p-2 font-mono text-[11.5px] leading-relaxed">
            {[...job.log].reverse().map((l, i) => (
              <div key={i} className={cn('flex gap-2', l.level === 'warn' && 'text-[#9a6c00] dark:text-[#f3c969]', l.level === 'error' && 'text-[#c03030]')}>
                <span className="shrink-0 text-fg-faint">{format(new Date(l.t), 'HH:mm:ss')}</span>
                <span>{l.msg}</span>
              </div>
            ))}
            {!job.log.length && <div className="text-fg-faint">Waiting to start…</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {live ? (
            <button className="btn btn-secondary" onClick={cancel}>
              Cancel import
            </button>
          ) : (
            <button className="btn btn-secondary" onClick={onBack}>
              New import
            </button>
          )}
          {job.workspaceId && !live && (
            <button className="btn btn-primary" onClick={open}>
              <ExternalLink size={14} /> Open workspace
            </button>
          )}
        </div>
        {job.status === 'completed' && (
          <p className="text-xs text-fg-muted">
            Next: open the workspace, then go to <b>Settings → People</b> to issue temporary passwords for teammates who should sign in.
          </p>
        )}
      </div>
    </div>
  );
}

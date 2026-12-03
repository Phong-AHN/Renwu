import { FEATURES } from '../../lib/features';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, KeyRound, Plus, Send, ShieldCheck, Trash2, Upload, Webhook, LogOut, CalendarSync, RefreshCw, BellRing } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { currentSubscription, disablePush, enablePush, pushSupported } from '../../lib/push';
import { useMe, useWorkspace } from '../../lib/hooks';
import { cn, copyToClipboard, timeAgo } from '../../lib/utils';
import { useAuth } from '../../store/auth';
import { confirmDialog, promptDialog } from '../ui/Modal';

function Header({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-[22px] font-bold">{title}</h1>
      <p className="text-[13px] text-fg-muted">{description}</p>
    </div>
  );
}

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button disabled={disabled} onClick={() => onChange(!on)} className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40', on ? 'bg-primary' : 'bg-line-strong')}>
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', on ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

/* ----------------------------- Avatar ----------------------------- */

export function AvatarUploader() {
  const me = useMe();
  const input = useRef<HTMLInputElement>(null);
  const setUser = (u: typeof me) => {
    const st = useAuth.getState();
    useAuth.setState({ ...st, user: { ...st.user!, ...u } });
    queryClient.invalidateQueries({ queryKey: ['me'] });
    queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
  };
  const upload = async (f: File) => {
    try {
      setUser(await api.upload<typeof me>('/me/avatar', f));
      toast.success('Photo updated');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex items-center gap-2">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0]).then(() => (e.target.value = ''))} />
      <button className="btn btn-secondary btn-sm" onClick={() => input.current?.click()}>
        <Upload size={13} /> Upload photo
      </button>
      {me.avatarUrl && (
        <button className="btn btn-ghost btn-sm" onClick={() => api.del<typeof me>('/me/avatar').then(setUser)}>
          Remove
        </button>
      )}
    </div>
  );
}

/* ----------------------------- Notifications ----------------------------- */

const TYPES: [string, string][] = [
  ['assigned', 'Assigned to me'],
  ['comment', 'Comments on my tasks'],
  ['mention', '@mentions'],
  ['comment_assigned', 'Comments assigned to me'],
  ['comment_resolved', 'My assigned comments resolved'],
  ['status', 'Status changes'],
  ['priority', 'Priority changes'],
  ['due_date', 'Due date changes'],
  ['due_soon', 'Due soon / overdue reminders'],
  ['reminder', 'My reminders'],
  ['dm', 'Direct messages'],
  ['chat_mention', 'Chat mentions'],
  ['chat_reply', 'Thread replies'],
  ['doc_comment', 'Doc comments'],
  ['automation', 'Automations'],
  ['form', 'Form responses'],
];

export function NotificationSettings() {
  const { data } = useQuery({ queryKey: ['notify-prefs'], queryFn: () => api.get<{ muted: string[]; email: boolean; emailAvailable: boolean }>('/me/notifications') });
  if (!data) return null;
  const save = async (p: Partial<{ muted: string[]; email: boolean }>) => {
    const next = { muted: data.muted, email: data.email, ...p };
    queryClient.setQueryData(['notify-prefs'], { ...data, ...next });
    await api.put('/me/notifications', next).catch((e) => toast.error(errorMessage(e)));
  };
  return (
    <div className="card mt-6 overflow-hidden">
      <div className="border-b border-line px-4 py-3">
        <div className="text-[14px] font-semibold">Notifications</div>
        <div className="text-xs text-fg-muted">Choose what reaches your Inbox{data.emailAvailable ? ' and e-mail' : ''}.</div>
      </div>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <div className="flex-1">
          <div className="text-[13px] font-medium">E-mail me too</div>
          <div className="text-xs text-fg-muted">{data.emailAvailable ? 'Each Inbox notification is also sent to your e-mail address.' : 'E-mail isn’t configured on this server yet (SMTP_URL).'}</div>
        </div>
        <Toggle on={data.email} disabled={!data.emailAvailable} onChange={(v) => save({ email: v })} />
      </div>
      <BrowserPushRow />
      {TYPES.filter(([k]) => FEATURES.chat || !['dm', 'chat_mention', 'chat_reply'].includes(k)).map(([k, l]) => (
        <div key={k} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
          <span className="flex-1 text-[13px]">{l}</span>
          <Toggle on={!data.muted.includes(k)} onChange={(v) => save({ muted: v ? data.muted.filter((x) => x !== k) : [...data.muted, k] })} />
        </div>
      ))}
    </div>
  );
}

/** "Browser notifications" for this device (Web Push). */
function BrowserPushRow() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    currentSubscription().then((s) => setOn(!!s && Notification.permission === 'granted'));
  }, []);
  const supported = pushSupported();
  const toggle = async (v: boolean) => {
    setBusy(true);
    try {
      if (v) await enablePush();
      else await disablePush();
      setOn(v);
      if (v) toast.success('Browser notifications are on for this device');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    const r = await api.post<{ sent: number }>('/push/test').catch((e) => (toast.error(errorMessage(e)), null));
    if (r) toast.success(r.sent ? `Test sent to ${r.sent} device(s)` : 'No device is subscribed yet');
  };
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3" data-testid="browser-push">
      <BellRing size={16} className="text-fg-faint" />
      <div className="flex-1">
        <div className="text-[13px] font-medium">Browser notifications on this device</div>
        <div className="text-xs text-fg-muted">
          {supported ? 'Pop-up notifications even when Renwu isn’t open. Turn on for each computer or phone you use.' : 'This browser doesn’t support notifications.'}
        </div>
      </div>
      {on && (
        <button className="btn btn-ghost btn-sm" onClick={test}>
          Send test
        </button>
      )}
      <Toggle on={!!on} disabled={!supported || busy || on === null} onChange={toggle} />
    </div>
  );
}

/* ----------------------------- Security (2FA) ----------------------------- */

export function SecuritySettings() {
  const { data, refetch } = useQuery({ queryKey: ['2fa'], queryFn: () => api.get<{ enabled: boolean; recoveryCodesLeft: number }>('/me/2fa') });
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = async () => {
    try {
      setSetup(await api.post('/me/2fa/setup'));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const enable = async () => {
    try {
      const r = await api.post<{ recoveryCodes: string[] }>('/me/2fa/enable', { code });
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      refetch();
      toast.success('Two-factor authentication is on');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const disable = async () => {
    const password = await promptDialog({ title: 'Turn off two-factor authentication', placeholder: 'Your password', confirmText: 'Turn off' });
    if (!password) return;
    try {
      await api.post('/me/2fa/disable', { password });
      refetch();
      toast.success('Two-factor authentication is off');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <>
      <Header title="Security" description="Protect your account with a second step when signing in." />
      <div className="card space-y-4 p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck size={22} className={data?.enabled ? 'text-[#00B884]' : 'text-fg-faint'} />
          <div className="flex-1">
            <div className="text-[14px] font-semibold">Two-factor authentication {data?.enabled ? '· On' : '· Off'}</div>
            <div className="text-[13px] text-fg-muted">Use an authenticator app (Google Authenticator, 1Password, Authy…) to get a 6-digit code at sign-in.</div>
            {data?.enabled && <div className="mt-1 text-xs text-fg-faint">{data.recoveryCodesLeft} recovery code(s) left</div>}
          </div>
          {data?.enabled ? (
            <button className="btn btn-secondary btn-sm" onClick={disable}>
              Turn off
            </button>
          ) : (
            !setup && (
              <button className="btn btn-primary btn-sm" onClick={start}>
                Set up
              </button>
            )
          )}
        </div>
        {setup && (
          <div className="flex gap-5 rounded-lg border border-line p-4">
            <img src={setup.qr} alt="QR code" className="h-[180px] w-[180px] rounded-lg border border-line bg-white p-1" />
            <div className="flex-1 space-y-2 text-[13px]">
              <p>1. Scan the QR code with your authenticator app (or enter this key):</p>
              <code className="block rounded bg-hover px-2 py-1 font-mono text-xs break-all">{setup.secret}</code>
              <p>2. Enter the 6-digit code it shows:</p>
              <div className="flex gap-2">
                <input className="input h-9 w-[140px] font-mono tracking-widest" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && enable()} />
                <button className="btn btn-primary" disabled={code.length !== 6} onClick={enable}>
                  Turn on
                </button>
              </div>
            </div>
          </div>
        )}
        {codes && (
          <div className="rounded-lg bg-[#F8AE00]/10 p-4 text-[13px]">
            <div className="mb-2 font-semibold">Save your recovery codes</div>
            <p className="mb-2 text-xs text-fg-muted">Each code works once if you lose your phone. They won’t be shown again.</p>
            <div className="grid grid-cols-4 gap-1 font-mono text-xs">
              {codes.map((c) => (
                <span key={c} className="rounded bg-surface px-2 py-1">
                  {c}
                </span>
              ))}
            </div>
            <button className="btn btn-secondary btn-sm mt-3" onClick={() => (copyToClipboard(codes.join('\n')), toast.success('Copied'))}>
              <Copy size={13} /> Copy codes
            </button>
          </div>
        )}
      </div>
      <div className="card mt-4 flex items-start gap-3 p-5">
        <LogOut size={20} className="mt-0.5 text-fg-faint" />
        <div className="flex-1">
          <div className="text-[14px] font-semibold">Sign out of other devices</div>
          <div className="text-[13px] text-fg-muted">Ends every other session (other browsers, phones). You stay signed in here. Changing or resetting your password does this too.</div>
        </div>
        <button
          className="btn btn-secondary btn-sm"
          onClick={async () => {
            if (!(await confirmDialog({ title: 'Sign out of all other devices?', confirmText: 'Sign them out' }))) return;
            try {
              const r = await api.post<{ token: string }>('/auth/logout-others');
              useAuth.getState().setAuth(r.token, useAuth.getState().user!);
              toast.success('Other devices are signed out');
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
        >
          Sign out others
        </button>
      </div>
    </>
  );
}

/* ----------------------------- Calendar sync ----------------------------- */

export function CalendarSyncSettings() {
  const wd = useWorkspace()!;
  const { data, refetch } = useQuery({ queryKey: ['calendar-feed', wd.ws.id], queryFn: () => api.get<{ url: string; scope: 'mine' | 'all' } | null>(`/calendar-feed?workspaceId=${wd.ws.id}`) });
  const save = async (body: { scope: 'mine' | 'all'; regenerate?: boolean }) => {
    try {
      await api.post('/calendar-feed', { workspaceId: wd.ws.id, ...body });
      await refetch();
      if (body.regenerate) toast.success('New link created — the old one stopped working');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const off = async () => {
    if (!(await confirmDialog({ title: 'Turn off calendar sync?', message: 'Calendars subscribed to this link stop updating.', confirmText: 'Turn off', danger: true }))) return;
    await api.del(`/calendar-feed?workspaceId=${wd.ws.id}`);
    refetch();
  };
  const scope = data?.scope ?? 'mine';
  return (
    <>
      <Header title="Calendar sync" description={`See your tasks from “${wd.ws.name}” in Google Calendar, Outlook or Apple Calendar.`} />
      <div className="card space-y-4 p-5">
        <div className="space-y-2">
          {(
            [
              ['mine', 'Tasks assigned to me', 'Your own work, by start and due date.'],
              ['all', 'Everything I can see', 'All dated tasks in the Spaces you have access to.'],
            ] as const
          ).map(([k, label, hint]) => (
            <label key={k} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', scope === k ? 'border-primary bg-primary-soft/40' : 'border-line hover:bg-hover')}>
              <input type="radio" className="mt-0.5 accent-[#7b68ee]" checked={scope === k} onChange={() => (data ? save({ scope: k }) : null)} disabled={!data} />
              <span>
                <span className="block text-[13px] font-medium">{label}</span>
                <span className="block text-xs text-fg-muted">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {data ? (
          <>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-fg-muted">Your private calendar link</div>
              <div className="flex gap-1.5">
                <input readOnly className="input h-9 flex-1 font-mono text-xs" value={data.url} onFocus={(e) => e.target.select()} data-testid="calendar-url" />
                <button className="btn btn-primary btn-sm h-9" onClick={() => (copyToClipboard(data.url), toast.success('Link copied'))}>
                  <Copy size={13} /> Copy
                </button>
              </div>
              <p className="mt-1.5 text-xs text-fg-faint">Keep it private: anyone with this link can see these tasks. Calendars refresh it every few hours.</p>
            </div>
            <ul className="space-y-1 rounded-lg bg-subtle p-3 text-[12.5px] text-fg-muted">
              <li>
                <b className="text-fg">Google Calendar:</b> Other calendars <b>+</b> → From URL → paste the link → Add calendar.
              </li>
              <li>
                <b className="text-fg">Outlook:</b> Add calendar → Subscribe from web → paste the link.
              </li>
              <li>
                <b className="text-fg">Apple Calendar:</b> File → New Calendar Subscription → paste the link.
              </li>
            </ul>
            <div className="flex gap-2">
              <button className="btn btn-secondary btn-sm" onClick={() => save({ scope, regenerate: true })}>
                <RefreshCw size={13} /> Reset link
              </button>
              <button className="btn btn-ghost btn-sm text-[#E44C4C]" onClick={off}>
                Turn off
              </button>
            </div>
          </>
        ) : (
          <button className="btn btn-primary" onClick={() => save({ scope: 'mine' })} data-testid="calendar-create">
            <CalendarSync size={14} /> Create calendar link
          </button>
        )}
      </div>
    </>
  );
}

/* ----------------------------- API tokens ----------------------------- */

export function ApiTokensSettings() {
  const { data, refetch } = useQuery({ queryKey: ['api-tokens'], queryFn: () => api.get<{ id: string; name: string; prefix: string; lastUsedAt: string | null; createdAt: string }[]>('/me/tokens') });
  const [fresh, setFresh] = useState<string | null>(null);
  const create = async () => {
    const name = await promptDialog({ title: 'New API token', placeholder: 'What is it for? e.g. Zapier, reporting script', confirmText: 'Create' });
    if (!name) return;
    try {
      const r = await api.post<{ token: string }>('/me/tokens', { name });
      setFresh(r.token);
      refetch();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const revoke = async (id: string, name: string) => {
    if (!(await confirmDialog({ title: `Revoke “${name}”?`, message: 'Apps using it stop working immediately.', confirmText: 'Revoke', danger: true }))) return;
    await api.del(`/me/tokens/${id}`);
    refetch();
  };
  return (
    <>
      <Header title="API" description="Personal tokens let scripts and tools use the Renwu API as you." />
      {fresh && (
        <div className="mb-4 rounded-lg bg-[#00B884]/10 p-4 text-[13px]">
          <div className="mb-1 font-semibold">Copy your new token now — it won’t be shown again</div>
          <div className="flex gap-2">
            <code className="flex-1 rounded bg-surface px-2 py-1.5 font-mono text-xs break-all">{fresh}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => (copyToClipboard(fresh), toast.success('Copied'))}>
              <Copy size={13} />
            </button>
          </div>
          <div className="mt-2 text-xs text-fg-muted">
            Use it as <code className="rounded bg-surface px-1">Authorization: Bearer {fresh.slice(0, 9)}…</code> on any <code className="rounded bg-surface px-1">{location.origin}/api/…</code> endpoint.
          </div>
        </div>
      )}
      <div className="card overflow-hidden">
        {data?.map((t) => (
          <div key={t.id} className="flex items-center gap-3 border-b border-line px-4 py-3 text-[13px] last:border-b-0">
            <KeyRound size={15} className="text-fg-muted" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{t.name}</div>
              <div className="text-xs text-fg-faint">
                <code>{t.prefix}…</code> · created {timeAgo(t.createdAt)} · {t.lastUsedAt ? `last used ${timeAgo(t.lastUsedAt)}` : 'never used'}
              </div>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => revoke(t.id, t.name)}>
              Revoke
            </button>
          </div>
        ))}
        {!data?.length && <div className="px-4 py-6 text-center text-[13px] text-fg-faint">No tokens yet.</div>}
      </div>
      <button className="btn btn-primary mt-3" onClick={create}>
        <Plus size={14} /> New token
      </button>
    </>
  );
}

/* ----------------------------- Webhooks ----------------------------- */

const EVENTS: [string, string][] = [
  ['task_created', 'Task created'],
  ['status_changed', 'Status changed'],
  ['priority_changed', 'Priority changed'],
  ['assignee_added', 'Assignee added'],
  ['tag_added', 'Tag added'],
  ['task_moved', 'Task moved'],
  ['comment_added', 'Comment posted'],
  ['field_changed', 'Custom field changed'],
  ['task_deleted', 'Task deleted'],
];

interface Hook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  lastStatus: number | null;
  lastError: string | null;
  lastAt: string | null;
  failures: number;
}

export function WebhooksSettings() {
  const wd = useWorkspace()!;
  const { data, refetch } = useQuery({ queryKey: ['webhooks', wd.ws.id], queryFn: () => api.get<Hook[]>(`/webhooks?workspaceId=${wd.ws.id}`) });
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [secret, setSecret] = useState<string | null>(null);
  const create = async () => {
    try {
      const r = await api.post<Hook & { secret: string }>('/webhooks', { workspaceId: wd.ws.id, url, events });
      setSecret(r.secret);
      setUrl('');
      setEvents([]);
      refetch();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const test = async (h: Hook) => {
    const r = await api.post<{ status: number | null; error: string | null }>(`/webhooks/${h.id}/test`);
    if (r.error) toast.error(`Test failed: ${r.error}`);
    else toast.success(`Delivered (HTTP ${r.status})`);
    refetch();
  };
  return (
    <>
      <Header title="Webhooks" description="Send task events to other apps. Payloads are signed with HMAC-SHA256 in the X-Renwu-Signature header." />
      {secret && (
        <div className="mb-4 rounded-lg bg-[#00B884]/10 p-4 text-[13px]">
          <div className="mb-1 font-semibold">Signing secret (shown once)</div>
          <div className="flex gap-2">
            <code className="flex-1 rounded bg-surface px-2 py-1.5 font-mono text-xs break-all">{secret}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => (copyToClipboard(secret), toast.success('Copied'))}>
              <Copy size={13} />
            </button>
          </div>
        </div>
      )}
      <div className="card mb-4 space-y-3 p-4">
        <input className="input" placeholder="https://example.com/hooks/renwu" value={url} onChange={(e) => setUrl(e.target.value)} />
        <div className="flex flex-wrap gap-1.5">
          {EVENTS.map(([k, l]) => (
            <button key={k} onClick={() => setEvents(events.includes(k) ? events.filter((x) => x !== k) : [...events, k])} className={cn('rounded-full border px-2.5 py-0.5 text-xs', events.includes(k) ? 'border-primary bg-primary-soft text-primary' : 'border-line text-fg-muted hover:bg-hover')}>
              {l}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="flex-1 text-xs text-fg-faint">{events.length ? `${events.length} event(s)` : 'All events'} · public https URLs only</span>
          <button className="btn btn-primary btn-sm" disabled={!url.startsWith('https://')} onClick={create}>
            <Plus size={13} /> Add webhook
          </button>
        </div>
      </div>
      <div className="card overflow-hidden">
        {data?.map((h) => (
          <div key={h.id} className="flex items-center gap-3 border-b border-line px-4 py-3 text-[13px] last:border-b-0">
            <Webhook size={15} className={h.active ? 'text-primary' : 'text-fg-faint'} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs">{h.url}</div>
              <div className="text-xs text-fg-faint">
                {h.events.length ? h.events.join(', ') : 'all events'}
                {h.lastAt && ` · last ${h.lastError ? `failed (${h.lastError})` : `HTTP ${h.lastStatus}`} ${timeAgo(h.lastAt)}`}
              </div>
            </div>
            <Toggle on={h.active} onChange={(v) => api.patch(`/webhooks/${h.id}`, { active: v }).then(() => refetch())} />
            <button className="icon-btn h-7 w-7" title="Send a test" onClick={() => test(h)}>
              <Send size={13} />
            </button>
            <button
              className="icon-btn h-7 w-7"
              onClick={async () => {
                if (await confirmDialog({ title: 'Delete webhook?', confirmText: 'Delete', danger: true })) api.del(`/webhooks/${h.id}`).then(() => refetch());
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        {!data?.length && <div className="px-4 py-6 text-center text-[13px] text-fg-faint">No webhooks yet.</div>}
      </div>
    </>
  );
}


import { cn } from '../lib/utils';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { useAuth } from '../store/auth';
import { useUI } from '../store/ui';
import type { User } from '../lib/types';
import { Logo } from '../components/ui/misc';

export default function LoginPage({ mode }: { mode: 'login' | 'register' }) {
  const setAuth = useAuth((s) => s.setAuth);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const finish = (res: { token: string; user: User }) => {
    queryClient.clear();
    useUI.getState().setWorkspaceId(null);
    if (res.user.theme) useUI.getState().setTheme(res.user.theme);
    setAuth(res.token, res.user);
    navigate('/home');
  };
  const verify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      finish(await api.post<{ token: string; user: User }>('/auth/2fa/verify', { ticket, code }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e?: React.FormEvent, creds?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const res =
        mode === 'login' || creds
          ? await api.post<{ token: string; user: User; twoFactor?: boolean; ticket?: string }>('/auth/login', creds ?? { email, password })
          : await api.post<{ token: string; user: User; twoFactor?: boolean; ticket?: string }>('/auth/register', { name, email, password, workspaceName });
      if (res.twoFactor && res.ticket) return setTicket(res.ticket);
      finish(res);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full bg-app">
      <div className="relative hidden w-[46%] overflow-hidden bg-[#1f1c2c] p-12 text-white lg:flex lg:flex-col">
        <div className="absolute -top-40 -left-40 h-[520px] w-[520px] rounded-full bg-[#7B68EE] opacity-40 blur-[120px]" />
        <div className="absolute -right-32 -bottom-40 h-[460px] w-[460px] rounded-full bg-[#FF5C93] opacity-30 blur-[120px]" />
        <div className="relative flex items-center gap-2.5">
          <Logo size={34} />
          <span className="text-xl font-bold tracking-tight">Renwu</span>
        </div>
        <div className="relative mt-auto max-w-md">
          <h1 className="text-[40px] leading-[1.1] font-bold tracking-tight">One app to replace them all.</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/70">Tasks, docs, goals, dashboards and chat — all in one place, built for teams that move fast.</p>
          <ul className="mt-8 space-y-3 text-[14px] text-white/85">
            {['List, Board, Calendar, Gantt, Table & Workload views', 'Realtime collaboration with comments & @mentions', 'Docs, Dashboards, Goals and time tracking'].map((f) => (
              <li key={f} className="flex items-center gap-2.5">
                <CheckCircle2 size={17} className="text-[#7B68EE]" /> {f}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-auto text-xs text-white/40">© {new Date().getFullYear()} Renwu</p>
      </div>

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Logo size={30} />
            <span className="text-lg font-bold">Renwu</span>
          </div>
          {!ticket && <h2 className="text-[26px] font-bold tracking-tight">{mode === 'login' ? 'Welcome back!' : 'Create your account'}</h2>}
          {!ticket && <p className="mt-1 text-[14px] text-fg-muted">{mode === 'login' ? 'Log in to continue to your workspace.' : 'Get started for free — no credit card needed.'}</p>}

          {ticket ? (
            <form onSubmit={verify} className="space-y-4">
              <div>
                <h2 className="text-[22px] font-bold">Two-factor authentication</h2>
                <p className="mt-1 text-[13px] text-fg-muted">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
              </div>
              <input autoFocus className="input h-11 text-center font-mono text-[20px] tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.trim())} />
              <button className="btn btn-primary h-10 w-full" disabled={busy || code.length < 6}>
                Verify
              </button>
              <button type="button" className="w-full text-center text-xs text-fg-muted hover:text-fg" onClick={() => (setTicket(null), setCode(''))}>
                Back to sign in
              </button>
            </form>
          ) : (
          <form onSubmit={submit} className="mt-7 space-y-3.5">
            {mode === 'register' && (
              <Field label="Full name">
                <input className="input h-10" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" />
              </Field>
            )}
            <Field label="Email">
              <input className="input h-10" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
            </Field>
            <Field label="Password">
              <input className="input h-10" type="password" required minLength={mode === 'register' ? 6 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </Field>
            {mode === 'register' && (
              <Field label="Workspace name (optional)">
                <input className="input h-10" value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="Acme Inc." />
              </Field>
            )}
            <button className="btn btn-primary h-10 w-full text-[14px]" disabled={busy}>
              {mode === 'login' ? 'Log in' : 'Create account'} <ArrowRight size={16} />
            </button>
          </form>
          )}

          {mode === 'login' && !ticket && (
            <button
              onClick={() => submit(undefined, { email: 'demo@renwu.dev', password: 'password123' })}
              disabled={busy}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-md border border-dashed border-primary/50 bg-primary-soft/50 text-[13px] font-medium text-primary hover:bg-primary-soft"
            >
              <Sparkles size={15} /> Explore the demo workspace
            </button>
          )}

          <p className={cn('mt-6 text-center text-[13px] text-fg-muted', ticket && 'hidden')}>
            {mode === 'login' ? (
              <>
                Don&apos;t have an account?{' '}
                <Link to="/register" className="font-medium text-primary hover:underline">
                  Sign up
                </Link>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <Link to="/login" className="font-medium text-primary hover:underline">
                  Log in
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-fg-muted">{label}</span>
      {children}
    </label>
  );
}

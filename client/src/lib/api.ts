import { QueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from '../store/auth';
import { useUI } from '../store/ui';
import type { Notification } from './types';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

let socket: Socket | null = null;

async function request<T>(method: string, url: string, body?: unknown, isForm = false, extra: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { ...extra };
  const token = useAuth.getState().token;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (socket?.id) headers['x-socket-id'] = socket.id;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${url}`, {
    method,
    headers,
    body: isForm ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401 && token) {
    useAuth.getState().logout();
  }
  if (!res.ok) throw new ApiError(data?.error || res.statusText || 'Request failed', res.status);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  patch: <T>(url: string, body: unknown, headers?: Record<string, string>) => request<T>('PATCH', url, body, false, headers),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
  upload: <T>(url: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<T>('POST', url, fd, true);
  },
};

export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : 'Something went wrong';
}

/* ----------------------------- Realtime ----------------------------- */

type Listener = (payload: any) => void;
const listeners = new Map<string, Set<Listener>>();

export function onSocket(event: string, fn: Listener) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(fn);
  return () => {
    listeners.get(event)?.delete(fn);
  };
}

export function getSocket() {
  return socket;
}

export function connectSocket(token: string) {
  socket?.disconnect();
  socket = io({ path: '/socket.io', auth: { token }, transports: ['websocket', 'polling'] });
  socket.on('invalidate', ({ keys }: { keys: unknown[][] }) => {
    for (const key of keys) queryClient.invalidateQueries({ queryKey: key });
  });
  socket.on('notification:new', (n: Notification) => {
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
    const ws = useUI.getState().workspaceId;
    if ((n as any).workspaceId && (n as any).workspaceId !== ws) return;
    toast(n.actor ? `${n.actor.name} ${n.text}` : n.text, {
      description: n.task?.name,
      action: n.task ? { label: 'Open', onClick: () => useUI.getState().openTask(n.task!.id) } : undefined,
    });
  });
  socket.onAny((event, payload) => {
    listeners.get(event)?.forEach((fn) => fn(payload));
  });
  socket.on('connect', () => {
    const ws = useUI.getState().workspaceId;
    if (ws) socket?.emit('workspace:join', ws);
  });
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

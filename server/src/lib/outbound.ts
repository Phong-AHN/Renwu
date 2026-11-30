/*
 * Outbound traffic: e-mail (SMTP, optional) and webhooks.
 * Webhook URLs must be public https endpoints — private/loopback/link-local addresses are refused
 * both when the hook is saved and right before each delivery (DNS can change).
 */
import { createHmac } from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import nodemailer from 'nodemailer';
import { prisma, parseJSON } from './core.js';
import { onTaskEvent, setNotificationMailer, type TaskEvent } from './tasks.js';

/* ----------------------------- E-mail ----------------------------- */

let transport: ReturnType<typeof nodemailer.createTransport> | null | undefined;
export const mailEnabled = () => !!process.env.SMTP_URL;

export async function sendMail(to: string, subject: string, text: string) {
  if (!mailEnabled()) return false;
  transport ??= nodemailer.createTransport(process.env.SMTP_URL!);
  try {
    await transport.sendMail({ from: process.env.MAIL_FROM || 'Renwu <no-reply@renwu.app>', to, subject, text });
    return true;
  } catch (e) {
    console.error('[mail] failed', e instanceof Error ? e.message : e);
    return false;
  }
}

/* ----------------------------- Webhooks ----------------------------- */

function isPrivateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

/** Throws if the URL isn't a public https endpoint. */
export async function assertPublicUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Enter a valid URL');
  }
  if (url.protocol !== 'https:') throw new Error('Webhook URLs must use https://');
  if (url.username || url.password) throw new Error('Credentials in the URL are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new Error('That host could not be resolved');
  if (addrs.some(isPrivateIp)) throw new Error('Webhooks can only call public addresses');
  return url;
}

export const WEBHOOK_EVENTS = ['task_created', 'status_changed', 'priority_changed', 'assignee_added', 'tag_added', 'task_moved', 'comment_added', 'field_changed', 'task_deleted'] as const;

export function sign(secret: string, body: string) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

export async function deliver(hook: { id: string; url: string; secret: string }, event: string, data: unknown) {
  const body = JSON.stringify({ event, at: new Date().toISOString(), data });
  let status: number | null = null;
  let error: string | null = null;
  try {
    await assertPublicUrl(hook.url);
    const res = await fetch(hook.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Renwu-Webhooks/1.0', 'x-renwu-event': event, 'x-renwu-signature': sign(hook.secret, body) },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    status = res.status;
    if (status >= 400) error = `HTTP ${status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  await prisma.webhook
    .update({ where: { id: hook.id }, data: { lastStatus: status, lastError: error, lastAt: new Date(), failures: error ? { increment: 1 } : 0 } })
    .catch(() => undefined);
  return { status, error };
}

/** Called for every task event; fans out to the workspace's matching hooks (non-blocking). */
export async function webhookHandler(e: TaskEvent) {
  const hooks = await prisma.webhook.findMany({ where: { workspaceId: e.workspaceId, active: true } });
  if (!hooks.length) return;
  const task = await prisma.task.findUnique({
    where: { id: e.taskId },
    select: { id: true, seq: true, name: true, listId: true, priority: true, dueDate: true, status: { select: { name: true, type: true } }, workspace: { select: { prefix: true } } },
  });
  const payload = {
    ...e.data,
    actorId: e.actorId,
    task: task ? { id: task.id, customId: `${task.workspace.prefix}-${task.seq}`, name: task.name, listId: task.listId, status: task.status, priority: task.priority, dueDate: task.dueDate } : { id: e.taskId },
  };
  for (const h of hooks) {
    const events = parseJSON<string[]>(h.events, []);
    if (events.length && !events.includes(e.type)) continue;
    void deliver(h, e.type, payload); // don't make the user's request wait for third parties
  }
}

export function registerWebhooks() {
  onTaskEvent(webhookHandler);
  if (mailEnabled()) setNotificationMailer(sendMail);
}

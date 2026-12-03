/*
 * Browser push notifications (Web Push). Every in-app notification is also pushed to the devices a
 * person enabled ("Browser notifications" in Settings → Notifications), so it shows even when the
 * Renwu tab is closed. Payloads are end-to-end encrypted to the browser by the Web Push protocol.
 *
 * The VAPID key pair identifies this server to the push services. It is generated on first use and
 * kept (encrypted) in AppSetting, unless VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set.
 */
import webpush from 'web-push';
import { prisma, appUrl } from './core.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { setNotificationPusher } from './tasks.js';

let keys: { publicKey: string; privateKey: string } | null = null;

export async function vapidKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    let row = await prisma.appSetting.findUnique({ where: { key: 'vapid' } });
    if (!row) {
      const k = webpush.generateVAPIDKeys();
      const value = JSON.stringify({ publicKey: k.publicKey, privateKey: encryptSecret(k.privateKey) });
      // Web and worker may race on first start: whoever wins, everyone uses the stored pair.
      await prisma.appSetting.create({ data: { key: 'vapid', value } }).catch(() => undefined);
      row = await prisma.appSetting.findUniqueOrThrow({ where: { key: 'vapid' } });
    }
    const v = JSON.parse(row.value) as { publicKey: string; privateKey: string };
    keys = { publicKey: v.publicKey, privateKey: decryptSecret(v.privateKey) };
  }
  const url = appUrl();
  webpush.setVapidDetails(url.startsWith('https://') ? url : 'mailto:noreply@renwu.app', keys.publicKey, keys.privateKey);
  return keys;
}

/** Push services browsers use; subscriptions pointing anywhere else are refused (no SSRF). */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com', ...(process.env.PUSH_ALLOW_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)];

export function checkPushEndpoint(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  const known = PUSH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  const extra = (process.env.PUSH_ALLOW_HOSTS ?? '').split(',').some((h) => h.trim() && host === h.trim());
  return known && (u.protocol === 'https:' || extra) && !u.username && !u.password;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/** Send to every device of a person; dead subscriptions are removed. */
export async function pushToUser(userId: string, payload: PushPayload) {
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  if (!subs.length) return 0;
  await vapidKeys();
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'normal', timeout: 8000 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
        else console.error('[push] failed', code ?? (e instanceof Error ? e.message : e));
      }
    }),
  );
  return sent;
}

export function registerPush() {
  setNotificationPusher((userId, payload) => void pushToUser(userId, payload).catch(() => undefined));
}

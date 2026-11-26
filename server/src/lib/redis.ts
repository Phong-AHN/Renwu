import { Redis, type RedisOptions } from 'ioredis';

/** Redis is optional locally; on Railway it powers Socket.IO fan-out and the BullMQ worker. */
export const hasRedis = () => !!process.env.REDIS_URL;

export function createRedis(opts: RedisOptions = {}) {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error('REDIS_URL is not set');
  return new Redis(url, {
    // family 0 resolves both IPv4 and IPv6 — required for Railway private networking.
    family: 0,
    // BullMQ requires this to be null for blocking connections.
    maxRetriesPerRequest: null,
    ...opts,
  });
}

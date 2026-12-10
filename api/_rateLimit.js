import { createHash } from 'node:crypto';
import net from 'node:net';

const memoryStore = globalThis.__adtRateLimiterStore || (globalThis.__adtRateLimiterStore = new Map());
const MAX_KEYS = 5000;

const ATOMIC_RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

export function isProductionRuntime() {
  if (process.env.FORCE_PROD_RUNTIME === 'true') return true;
  if (process.env.VITEST === 'true') return false;
  return process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
}

function extractClientIp(req) {
  const vercelIp = req?.headers?.['x-vercel-forwarded-for'];
  const realIp = req?.headers?.['x-real-ip'];
  const expressIp = req?.ip;
  const forwarded = req?.headers?.['x-forwarded-for'];
  const cfIp = req?.headers?.['cf-connecting-ip'];
  const firstForwarded = forwarded ? String(forwarded).split(',')[0] : '';
  const candidate =
    vercelIp ||
    realIp ||
    expressIp ||
    firstForwarded ||
    cfIp ||
    req?.socket?.remoteAddress ||
    'unknown';
  return String(candidate).trim().slice(0, 100);
}

function hashKey(scope, ip) {
  return scope + ':' + createHash('sha256').update(scope + '|' + ip).digest('hex').slice(0, 32);
}

async function checkUpstash(key, limit, windowMs) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  try {
    const base = url.replace(/\/$/, '');
    const r = await fetch(base, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['EVAL', ATOMIC_RATE_LIMIT_LUA, '1', key, String(windowMs)]),
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) return null;
    const data = await r.json();
    const pair = Array.isArray(data?.result) ? data.result : null;
    if (!pair || pair.length < 2) return null;

    const count = Number(pair[0] ?? 0);
    let ttl = Number(pair[1] ?? windowMs);
    if (!Number.isFinite(count) || count <= 0) return null;
    if (!Number.isFinite(ttl) || ttl <= 0) ttl = windowMs;

    const resetAt = Date.now() + Math.max(1000, ttl);
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetSeconds: Math.max(1, Math.ceil(ttl / 1000)),
      resetAt,
      store: 'upstash',
    };
  } catch {
    return null;
  }
}

function checkMemory(key, limit, windowMs) {
  const now = Date.now();
  const timestamps = (memoryStore.get(key) || []).filter((ts) => now - ts < windowMs);
  const allowed = timestamps.length < limit;
  if (allowed) {
    timestamps.push(now);
  }
  memoryStore.set(key, timestamps);

  if (memoryStore.size > MAX_KEYS) {
    for (const [entryKey, list] of memoryStore) {
      if (!list.some((ts) => now - ts < windowMs)) {
        memoryStore.delete(entryKey);
      }
      if (memoryStore.size <= MAX_KEYS * 0.8) break;
    }
  }

  const oldest = timestamps[0] || now;
  const resetMs = Math.max(1000, windowMs - (now - oldest));
  return {
    allowed,
    limit,
    remaining: Math.max(0, limit - timestamps.length),
    resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
    resetAt: now + resetMs,
    store: 'memory',
  };
}

export async function applyRateLimit(req, res, { scope, limit, windowMs }) {
  const key = hashKey(scope, extractClientIp(req));
  const result = (await checkUpstash(key, limit, windowMs)) || checkMemory(key, limit, windowMs);

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.resetSeconds));
  }
  return result;
}

export function isSafeHttpsUrl(rawUrl, allowedHosts = null) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;

    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '::1'
    ) {
      return false;
    }

    const ipType = net.isIP(host);
    if (ipType === 4) {
      const parts = host.split('.').map(Number);
      if (
        parts[0] === 10 ||
        parts[0] === 127 ||
        parts[0] === 0 ||
        (parts[0] === 169 && parts[1] === 254) ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168) ||
        (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
      ) {
        return false;
      }
    } else if (ipType === 6) {
      if (
        host === '::' ||
        host === '::1' ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe80')
      ) {
        return false;
      }
    }

    if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
      return allowedHosts.some((allowed) => host === allowed || host.endsWith('.' + allowed));
    }
    return true;
  } catch {
    return false;
  }
}

export function parseJsonBody(req) {
  if (req.body == null || req.body === '') return {};
  if (typeof req.body === 'object') return req.body;
  return JSON.parse(String(req.body));
}

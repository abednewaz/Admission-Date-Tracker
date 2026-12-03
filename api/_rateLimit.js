import { createHash } from 'node:crypto';
import net from 'node:net';

const memoryStore = globalThis.__adtRateLimiterStore || (globalThis.__adtRateLimiterStore = new Map());
const MAX_KEYS = 5000;

function extractClientIp(req) {
  const cfIp = req?.headers?.['cf-connecting-ip'];
  const vercelIp = req?.headers?.['x-vercel-forwarded-for'];
  const realIp = req?.headers?.['x-real-ip'];
  const forwarded = req?.headers?.['x-forwarded-for'];
  const candidate = cfIp || vercelIp || (forwarded ? String(forwarded).split(',')[0] : '') || realIp || req?.ip || req?.socket?.remoteAddress || 'unknown';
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
    const r = await fetch(base + '/pipeline', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', key],
        ['PTTL', key],
      ]),
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) return null;
    const results = await r.json();
    const count = Number(results?.[0]?.result ?? 0);
    let ttl = Number(results?.[1]?.result ?? -1);
    if (ttl < 0) {
      await fetch(base + '/pexpire/' + encodeURIComponent(key) + '/' + String(windowMs), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(1000),
      }).catch(() => {});
      ttl = windowMs;
    }
    const resetAt = Date.now() + Math.max(1000, ttl);
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetSeconds: Math.max(1, Math.ceil(ttl / 1000)),
      resetAt,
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
      if (host === '::' || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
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

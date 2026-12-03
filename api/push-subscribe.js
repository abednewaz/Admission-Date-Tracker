import { applyRateLimit, isSafeHttpsUrl, parseJsonBody } from './_rateLimit.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET ||
  process.env.SUPABASE_SECRET_KEY_2;

const BASE64URL_RE = /^[A-Za-z0-9_-]{8,256}={0,2}$/;

function json(res, status, body) {
  res.status(status).json(body);
}

const memorySubscriptions = globalThis.__adtMemorySubscriptions || (globalThis.__adtMemorySubscriptions = new Map());

async function deleteSubscription(endpoint) {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    const deleted = memorySubscriptions.delete(endpoint);
    return { ok: true, removed: deleted ? 1 : 0, mode: 'memory' };
  }

  const target =
    SUPABASE_URL.replace(/\/$/, '') +
    '/rest/v1/push_subscriptions?endpoint=eq.' +
    encodeURIComponent(endpoint);
  const response = await fetch(target, {
    method: 'DELETE',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      Prefer: 'return=representation',
    },
  });
  if (!response.ok) {
    console.error('Supabase push unsubscribe error:', response.status);
    return { ok: false, status: 502 };
  }
  const rows = await response.json().catch(() => []);
  return { ok: true, removed: Array.isArray(rows) ? rows.length : 1 };
}

export default async function handler(req, res) {
  res.setHeader('Allow', 'POST, DELETE');
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return json(res, 405, { error: 'Method not allowed' });
  }

  const limitResult = await applyRateLimit(req, res, {
    scope: 'push-subscribe',
    limit: 20,
    windowMs: 10 * 60 * 1000,
  });
  if (!limitResult.allowed) {
    return json(res, 429, { error: 'Too many subscription requests. Please try again later.' });
  }

  let body;
  try {
    body = parseJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid JSON request body' });
  }

  try {
    if (req.method === 'DELETE' || body?.action === 'unsubscribe') {
      const endpoint = String(body?.endpoint || req.query?.endpoint || '').trim();
      if (!isSafeHttpsUrl(endpoint) || endpoint.length > 2048) {
        return json(res, 400, { error: 'Valid push endpoint is required to unsubscribe' });
      }
      const deleted = await deleteSubscription(endpoint);
      if (!deleted.ok) {
        return json(res, 502, { error: 'Could not remove subscription right now' });
      }
      return json(res, 200, { ok: true, unsubscribed: true, removed: deleted.removed, ...(deleted.mode ? { mode: deleted.mode } : {}) });
    }

    const endpoint = String(body?.endpoint || '').trim();
    const p256dh = String(body?.keys?.p256dh || '').trim();
    const auth = String(body?.keys?.auth || '').trim();

    if (!isSafeHttpsUrl(endpoint) || endpoint.length > 2048 || !BASE64URL_RE.test(p256dh) || !BASE64URL_RE.test(auth)) {
      return json(res, 400, { error: 'Invalid push subscription' });
    }

    const markedUniversities = Array.isArray(body.markedUniversities)
      ? [...new Set(body.markedUniversities.filter((x) => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 120)))].slice(0, 100)
      : [];
    const storedSubscription = {
      endpoint,
      expirationTime: typeof body.expirationTime === 'number' || body.expirationTime === null ? body.expirationTime : null,
      keys: { p256dh, auth },
      markedUniversities,
      isAppInstalled: body.isAppInstalled === true,
      language: body.language === 'bn' ? 'bn' : 'en',
      updatedAt: new Date().toISOString(),
    };

    if (!SUPABASE_URL || !SUPABASE_KEY) {
      memorySubscriptions.set(endpoint, storedSubscription);
      return json(res, 200, { ok: true, mode: 'memory', markedCount: markedUniversities.length });
    }

    const response = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/push_subscriptions', {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([{ endpoint, subscription: storedSubscription }]),
    });

    if (!response.ok) {
      console.error('Supabase push subscribe error:', response.status);
      return json(res, 502, { error: 'Could not save subscription' });
    }
    return json(res, 200, { ok: true, markedCount: markedUniversities.length });
  } catch (error) {
    console.error('Push subscription handler error:', error);
    return json(res, 500, { error: 'Subscription failed' });
  }
}

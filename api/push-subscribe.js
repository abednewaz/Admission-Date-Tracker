import { applyRateLimit, isSafeHttpsUrl, parseJsonBody } from './_rateLimit.js';
import { advanceUpdatedAt, fetchWithRetry, getPushEnv, mergeSubscriptionState } from './_push.js';

const BASE64URL_RE = /^[A-Za-z0-9_-]{8,256}={0,2}$/;

function json(res, status, body) {
  res.status(status).json(body);
}

const memorySubscriptions = globalThis.__adtMemorySubscriptions || (globalThis.__adtMemorySubscriptions = new Map());

function buildMergedSubscription(latest, userUpdate) {
  const base = latest && typeof latest === 'object' ? latest : {};
  const merged = {
    ...base,
    endpoint: userUpdate.endpoint,
    expirationTime: userUpdate.expirationTime,
    keys: userUpdate.keys,
    markedUniversities: userUpdate.markedUniversities,
    isAppInstalled: userUpdate.isAppInstalled,
    language: userUpdate.language,
  };
  if (base.sentExamNotifications && typeof base.sentExamNotifications === 'object') {
    merged.sentExamNotifications = base.sentExamNotifications;
  }
  if (base.sentBroadcasts && typeof base.sentBroadcasts === 'object') {
    merged.sentBroadcasts = base.sentBroadcasts;
  }
  if (typeof base.sentDailyDate === 'string' && base.sentDailyDate) {
    merged.sentDailyDate = base.sentDailyDate;
  }
  return merged;
}

function isUniqueEndpointConflict(status, bodyText) {
  return status === 409 || /23505|duplicate key|unique constraint/i.test(String(bodyText || ''));
}

async function findExistingSubscriptionRow(env, endpoint) {
  const target =
    `${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&select=id,endpoint,subscription&limit=1`;
  try {
    const res = await fetchWithRetry(
      target,
      {
        headers: {
          apikey: env.supabaseKey,
          Authorization: `Bearer ${env.supabaseKey}`,
        },
      },
      { attempts: 2, timeoutMs: 4000 }
    );
    if (!res.ok) {
      return { ok: false, found: false, row: null };
    }
    const rows = await res.json().catch(() => null);
    if (!Array.isArray(rows)) {
      return { ok: false, found: false, row: null };
    }
    if (rows.length === 0) {
      return { ok: true, found: false, row: null };
    }
    const row = rows[0];
    if (row?.id === undefined || row?.id === null || row?.id === '') {
      return { ok: false, found: false, row: null };
    }
    return {
      ok: true,
      found: true,
      row: {
        id: row.id,
        subscription: row.subscription && typeof row.subscription === 'object' ? row.subscription : {},
      },
    };
  } catch {
    return { ok: false, found: false, row: null };
  }
}

async function saveSubscriptionWithCas(env, userUpdate) {
  const lookup = await findExistingSubscriptionRow(env, userUpdate.endpoint);
  if (!lookup.ok) {
    return { ok: false, status: 502 };
  }

  if (lookup.found) {
    const mergeResult = await mergeSubscriptionState(env, lookup.row.id, lookup.row.subscription, (latest) =>
      buildMergedSubscription(latest, userUpdate)
    );
    if (!mergeResult.ok) {
      return { ok: false, status: 502 };
    }
    if (!mergeResult.deleted) {
      return { ok: true };
    }
  }

  const base = env.supabaseUrl.replace(/\/$/, '');
  const initialSubscription = {
    ...buildMergedSubscription(null, userUpdate),
    updatedAt: advanceUpdatedAt(null),
  };

  const postRes = await fetchWithRetry(
    `${base}/rest/v1/push_subscriptions`,
    {
      method: 'POST',
      headers: {
        apikey: env.supabaseKey,
        Authorization: `Bearer ${env.supabaseKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify([{ endpoint: userUpdate.endpoint, subscription: initialSubscription }]),
    },
    { attempts: 2, timeoutMs: 6000 }
  );

  if (postRes.ok) {
    return { ok: true };
  }

  const errText = await postRes.text().catch(() => '');
  if (isUniqueEndpointConflict(postRes.status, errText)) {
    const conflictLookup = await findExistingSubscriptionRow(env, userUpdate.endpoint);
    if (!conflictLookup.ok || !conflictLookup.found) {
      return { ok: false, status: 502 };
    }
    const conflictMerge = await mergeSubscriptionState(
      env,
      conflictLookup.row.id,
      conflictLookup.row.subscription,
      (latest) => buildMergedSubscription(latest, userUpdate)
    );
    if (!conflictMerge.ok || conflictMerge.deleted) {
      return { ok: false, status: 502 };
    }
    return { ok: true };
  }

  console.error('Supabase push subscribe error:', postRes.status);
  return { ok: false, status: 502 };
}

async function deleteSubscription(env, endpoint) {
  if (!env.supabaseUrl || !env.supabaseKey) {
    const deleted = memorySubscriptions.delete(endpoint);
    return { ok: true, removed: deleted ? 1 : 0, mode: 'memory' };
  }

  const target =
    `${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`;
  const response = await fetchWithRetry(
    target,
    {
      method: 'DELETE',
      headers: {
        apikey: env.supabaseKey,
        Authorization: `Bearer ${env.supabaseKey}`,
        Prefer: 'return=representation',
      },
    },
    { attempts: 2, timeoutMs: 6000 }
  );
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

  const env = getPushEnv();

  try {
    if (req.method === 'DELETE' || body?.action === 'unsubscribe') {
      const endpoint = String(body?.endpoint || req.query?.endpoint || '').trim();
      if (!isSafeHttpsUrl(endpoint) || endpoint.length > 2048) {
        return json(res, 400, { error: 'Valid push endpoint is required to unsubscribe' });
      }
      const deleted = await deleteSubscription(env, endpoint);
      if (!deleted.ok) {
        return json(res, 502, { error: 'Could not remove subscription right now' });
      }
      return json(res, 200, {
        ok: true,
        unsubscribed: true,
        removed: deleted.removed,
        ...(deleted.mode ? { mode: deleted.mode } : {}),
      });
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

    const userUpdate = {
      endpoint,
      expirationTime: typeof body.expirationTime === 'number' || body.expirationTime === null ? body.expirationTime : null,
      keys: { p256dh, auth },
      markedUniversities,
      isAppInstalled: body.isAppInstalled === true,
      language: body.language === 'bn' ? 'bn' : 'en',
    };

    if (!env.supabaseUrl || !env.supabaseKey) {
      const existing = memorySubscriptions.get(endpoint) || null;
      const merged = buildMergedSubscription(existing, userUpdate);
      merged.updatedAt = advanceUpdatedAt(existing?.updatedAt);
      memorySubscriptions.set(endpoint, merged);
      return json(res, 200, { ok: true, mode: 'memory', markedCount: markedUniversities.length });
    }

    const saved = await saveSubscriptionWithCas(env, userUpdate);
    if (!saved.ok) {
      return json(res, saved.status || 502, { error: 'Could not save subscription' });
    }
    return json(res, 200, { ok: true, markedCount: markedUniversities.length });
  } catch (error) {
    console.error('Push subscription handler error:', error);
    return json(res, 500, { error: 'Subscription failed' });
  }
}

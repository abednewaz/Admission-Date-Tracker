import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import webpush from 'web-push';

const DEFAULT_GITHUB_REPOSITORY = 'abednewaz/Admission-Date-Tracker';
const DEFAULT_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const DEFAULT_OIDC_AUDIENCE = 'https://admissiontracker.site';

let jwksCache = null;

function getJoseAndJwks() {
  if (!jwksCache) {
    const josePromise = import('jose');
    jwksCache = josePromise.then((jose) => ({
      jwtVerify: jose.jwtVerify,
      jwks: jose.createRemoteJWKSet(new URL(`${DEFAULT_OIDC_ISSUER}/.well-known/jwks`)),
    }));
  }
  return jwksCache;
}

const memoryBroadcastCache =
  globalThis.__adtBroadcastDedup || (globalThis.__adtBroadcastDedup = new Map());

export function getPushEnv() {
  return {
    supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '',
    supabaseKey:
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET ||
      process.env.SUPABASE_SECRET_KEY_2 ||
      '',
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:the.abednewaz@gmail.com',
    broadcastSecret: process.env.PUSH_BROADCAST_SECRET || '',
    upstashUrl: process.env.UPSTASH_REDIS_REST_URL || '',
    upstashToken: process.env.UPSTASH_REDIS_REST_TOKEN || '',
  };
}

export function hasRequiredPushEnv(env = getPushEnv()) {
  return Boolean(env.supabaseUrl && env.supabaseKey && env.vapidPublicKey && env.vapidPrivateKey);
}

export function redactEndpointHost(endpoint) {
  try {
    return new URL(String(endpoint || '')).hostname || 'unknown';
  } catch {
    return 'invalid';
  }
}

export function safeSecretMatch(provided, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(`Bearer ${String(expected)}`, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function verifyGitHubOidcToken(
  token,
  {
    allowedWorkflowPaths = [],
    allowedEvents = ['schedule', 'workflow_dispatch'],
    repository = DEFAULT_GITHUB_REPOSITORY,
    audience = DEFAULT_OIDC_AUDIENCE,
    issuer = DEFAULT_OIDC_ISSUER,
  } = {}
) {
  try {
    const { jwtVerify, jwks } = await getJoseAndJwks();
    const { payload } = await jwtVerify(token, jwks, { issuer, audience });
    if (payload.repository !== repository) return false;
    if (payload.ref !== 'refs/heads/main') return false;
    if (!allowedEvents.includes(payload.event_name)) return false;

    const workflowRef = String(payload.workflow_ref || payload.job_workflow_ref || '');
    return allowedWorkflowPaths.some((path) => workflowRef.endsWith(`${path}@refs/heads/main`));
  } catch {
    return false;
  }
}

export async function authorizeAutomationRequest(
  req,
  {
    allowedWorkflowPaths = [],
    allowedEvents = ['schedule', 'workflow_dispatch'],
    allowSecret = true,
  } = {}
) {
  const env = getPushEnv();
  const authorization = String(req?.headers?.authorization || '');
  if (allowSecret && safeSecretMatch(authorization, env.broadcastSecret)) {
    return { ok: true, method: 'secret' };
  }
  const prefix = 'Bearer ';
  if (!authorization.startsWith(prefix)) {
    return { ok: false, method: null };
  }
  const oidcOk = await verifyGitHubOidcToken(authorization.slice(prefix.length), {
    allowedWorkflowPaths,
    allowedEvents,
  });
  return { ok: oidcOk, method: oidcOk ? 'oidc' : null };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(
  url,
  options = {},
  { attempts = 3, timeoutMs = 8000, baseDelayMs = 250 } = {}
) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(timeoutMs),
      });
      if ((response.status === 429 || response.status >= 500) && attempt < attempts - 1) {
        const retryAfter = Number(response.headers?.get?.('retry-after') || 0);
        const delay = retryAfter > 0 ? Math.min(3000, retryAfter * 1000) : baseDelayMs * 2 ** attempt;
        await sleep(delay);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await sleep(baseDelayMs * 2 ** attempt);
      }
    }
  }
  throw lastError || new Error('Request failed after retries');
}

export async function loadAllSubscriptions(env = getPushEnv(), { pageSize = 500, maxPages = 20 } = {}) {
  const base = env.supabaseUrl.replace(/\/$/, '');
  const allRows = [];

  for (let page = 0; page < maxPages; page++) {
    const start = page * pageSize;
    const end = start + pageSize - 1;
    const response = await fetchWithRetry(
      `${base}/rest/v1/push_subscriptions?select=id,endpoint,subscription&order=id.asc`,
      {
        headers: {
          apikey: env.supabaseKey,
          Authorization: `Bearer ${env.supabaseKey}`,
          Range: `${start}-${end}`,
        },
      },
      { attempts: 3, timeoutMs: 8000 }
    );

    if (!response.ok && response.status !== 206) {
      const err = new Error(`Could not load subscriptions (HTTP ${response.status})`);
      err.status = response.status;
      throw err;
    }

    const batch = await response.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allRows;
}

export async function deleteSubscriptionById(env, rowId) {
  const base = env.supabaseUrl.replace(/\/$/, '');
  const response = await fetchWithRetry(
    `${base}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(rowId)}`,
    {
      method: 'DELETE',
      headers: {
        apikey: env.supabaseKey,
        Authorization: `Bearer ${env.supabaseKey}`,
      },
    },
    { attempts: 2, timeoutMs: 6000 }
  );
  return response.ok;
}

export function advanceUpdatedAt(prevUpdatedAt) {
  const prevMs =
    typeof prevUpdatedAt === 'string' && prevUpdatedAt
      ? Date.parse(prevUpdatedAt)
      : Number.NaN;
  const nextMs = Number.isFinite(prevMs)
    ? Math.max(Date.now(), prevMs + 1)
    : Date.now();
  return new Date(nextMs).toISOString();
}

export async function patchSubscriptionState(env, rowId, updatedSubscription) {
  const base = env.supabaseUrl.replace(/\/$/, '');
  const subscriptionPayload =
    updatedSubscription && typeof updatedSubscription === 'object'
      ? {
          ...updatedSubscription,
          updatedAt: advanceUpdatedAt(updatedSubscription.updatedAt),
        }
      : updatedSubscription;
  const response = await fetchWithRetry(
    `${base}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(rowId)}`,
    {
      method: 'PATCH',
      headers: {
        apikey: env.supabaseKey,
        Authorization: `Bearer ${env.supabaseKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ subscription: subscriptionPayload }),
    },
    { attempts: 2, timeoutMs: 6000 }
  );
  return response.ok;
}

export async function mergeSubscriptionState(env, rowId, fallbackStored, mutateFn, { maxAttempts = 4 } = {}) {
  const base = env.supabaseUrl.replace(/\/$/, '');
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let latest = null;
    try {
      const getRes = await fetchWithRetry(
        `${base}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(rowId)}&select=id,subscription&limit=1`,
        {
          headers: {
            apikey: env.supabaseKey,
            Authorization: `Bearer ${env.supabaseKey}`,
          },
        },
        { attempts: 2, timeoutMs: 5000 }
      );
      if (!getRes.ok) {
        return { ok: false, deleted: false, conflict: false };
      }
      const rows = await getRes.json().catch(() => null);
      if (!Array.isArray(rows)) {
        return { ok: false, deleted: false, conflict: false };
      }
      if (rows.length === 0) {
        return { ok: true, deleted: true, conflict: false };
      }
      const matched = rows.find((r) => String(r?.id) === String(rowId)) || rows[0];
      latest = matched?.subscription && typeof matched.subscription === 'object' ? matched.subscription : null;
    } catch {
      return { ok: false, deleted: false, conflict: false };
    }

    const baseState = latest || fallbackStored || {};
    const mutated = mutateFn(baseState, fallbackStored || {});
    const mutatedObject = mutated && typeof mutated === 'object' ? mutated : {};
    const nextUpdatedAt = advanceUpdatedAt(baseState.updatedAt);
    const nextState = {
      ...baseState,
      ...mutatedObject,
      updatedAt: nextUpdatedAt,
    };
    for (const key of Object.keys(nextState)) {
      if (nextState[key] === undefined) {
        delete nextState[key];
      }
    }
    const dbUpdatedAtSource = latest ? latest.updatedAt : baseState.updatedAt;
    const prevUpdatedAt =
      typeof dbUpdatedAtSource === 'string' && dbUpdatedAtSource ? dbUpdatedAtSource : null;
    const filter = prevUpdatedAt
      ? `id=eq.${encodeURIComponent(rowId)}&subscription->>updatedAt=eq.${encodeURIComponent(prevUpdatedAt)}`
      : `id=eq.${encodeURIComponent(rowId)}&subscription->>updatedAt=is.null`;

    try {
      const patchRes = await fetchWithRetry(
        `${base}/rest/v1/push_subscriptions?${filter}`,
        {
          method: 'PATCH',
          headers: {
            apikey: env.supabaseKey,
            Authorization: `Bearer ${env.supabaseKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: JSON.stringify({ subscription: nextState }),
        },
        { attempts: 2, timeoutMs: 6000 }
      );
      if (!patchRes.ok) {
        return { ok: false, deleted: false, conflict: false };
      }
      if (patchRes.status === 204) {
        // A 204 has no representation, so it cannot prove that the CAS filter matched.
        // Re-read the row and only accept the write if our unique updatedAt marker is present.
        const verifyRes = await fetchWithRetry(
          `${base}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(rowId)}&select=id,subscription&limit=1`,
          {
            headers: {
              apikey: env.supabaseKey,
              Authorization: `Bearer ${env.supabaseKey}`,
            },
          },
          { attempts: 2, timeoutMs: 5000 }
        );
        if (!verifyRes.ok) {
          return { ok: false, deleted: false, conflict: false };
        }
        const verifyRows = await verifyRes.json().catch(() => null);
        if (!Array.isArray(verifyRows)) {
          return { ok: false, deleted: false, conflict: false };
        }
        if (verifyRows.length === 0) {
          return { ok: true, deleted: true, conflict: false };
        }
        const verifiedState = verifyRows[0]?.subscription;
        if (verifiedState?.updatedAt === nextUpdatedAt) {
          return { ok: true, deleted: false, conflict: false, subscription: verifiedState };
        }
        // The write was not confirmed; treat this as a CAS miss and retry from fresh state.
        continue;
      }
      const updatedRows = await patchRes.json().catch(() => null);
      if (Array.isArray(updatedRows)) {
        if (updatedRows.length > 0) {
          return { ok: true, deleted: false, conflict: false, subscription: nextState };
        }
        // Zero rows matched the optimistic updatedAt check; re-read fresh row and retry merge.
        continue;
      }
      return { ok: false, deleted: false, conflict: false };
    } catch {
      return { ok: false, deleted: false, conflict: false };
    }
  }
  return { ok: false, deleted: false, conflict: true };
}

export function pruneStaleSentKeys(sentMap, nowMs = Date.now(), maxAgeMs = 45 * 24 * 60 * 60 * 1000) {
  if (!sentMap || typeof sentMap !== 'object' || Array.isArray(sentMap)) {
    return { pruned: false, next: {} };
  }
  const next = {};
  let pruned = false;
  for (const [key, value] of Object.entries(sentMap)) {
    const ts = typeof value === 'string' ? Date.parse(value) : Number(value);
    if (Number.isFinite(ts) && nowMs - ts > maxAgeMs) {
      pruned = true;
      continue;
    }
    next[key] = value;
  }
  return { pruned, next };
}

export async function sendWebPushWithRetry(
  pushSubscription,
  payloadJson,
  { ttl = 86400, attempts = 2, baseDelayMs = 250 } = {}
) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await webpush.sendNotification(pushSubscription, payloadJson, { TTL: ttl });
      return { ok: true };
    } catch (error) {
      lastError = error;
      const status = Number(error?.statusCode || 0);
      if (status === 404 || status === 410) {
        return { ok: false, expired: true, status, error };
      }
      const transient = status === 429 || status >= 500 || status === 0;
      if (transient && attempt < attempts - 1) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }
      return { ok: false, expired: false, status, error };
    }
  }
  return { ok: false, expired: false, status: Number(lastError?.statusCode || 0), error: lastError };
}

export async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, items.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) break;
        results[index] = await worker(items[index], index);
      }
    })
  );

  return results;
}

export function buildBroadcastKey(notice) {
  if (typeof notice?.idempotencyKey === 'string' && notice.idempotencyKey.trim()) {
    return `broadcast:${createHash('sha256').update(notice.idempotencyKey.trim()).digest('hex').slice(0, 40)}`;
  }
  const canonicalUrl = String(notice?.url || '').trim().replace(/\/+$/, '').toLowerCase();
  const raw = [
    String(notice?.university || '').trim().toLowerCase(),
    String(notice?.title || '').trim().toLowerCase(),
    String(notice?.date || '').trim(),
    canonicalUrl,
  ].join('|');
  return `broadcast:${createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
}

async function runUpstashCommand(env, commandParts, { attempts = 2, timeoutMs = 2500 } = {}) {
  const base = env.upstashUrl.replace(/\/$/, '');
  const res = await fetchWithRetry(
    base,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.upstashToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commandParts),
    },
    { attempts, timeoutMs }
  );
  if (!res.ok) {
    throw new Error(`Upstash REST returned HTTP ${res.status}`);
  }
  return res.json();
}

export async function claimBroadcastIdempotencyKey(
  key,
  { inFlightTtlMs = 120 * 1000 } = {}
) {
  const env = getPushEnv();
  const now = Date.now();
  const lockToken = randomUUID();
  let degradedReason = null;

  if (env.upstashUrl && env.upstashToken) {
    try {
      const data = await runUpstashCommand(env, ['SET', key, lockToken, 'PX', String(inFlightTtlMs), 'NX']);
      if (data?.result === 'OK') {
        memoryBroadcastCache.set(key, { expiresAt: now + inFlightTtlMs, lockToken });
        return {
          claimed: true,
          store: 'upstash',
          durable: true,
          degraded: false,
          reason: null,
          lockToken,
        };
      }
      if (data?.result === null) {
        return {
          claimed: false,
          store: 'upstash',
          durable: true,
          degraded: false,
          reason: null,
          lockToken: null,
        };
      }
      degradedReason = 'upstash_unexpected_response';
    } catch (err) {
      degradedReason = 'upstash_unavailable';
      console.warn(
        `[push-idempotency] Upstash Redis unavailable (${err?.message || 'error'}); falling back to per-subscriber Supabase dedup and volatile in-memory batch lock.`
      );
    }
  } else {
    degradedReason = 'upstash_not_configured';
    console.warn(
      '[push-idempotency] UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN missing; cross-instance batch lock is degraded (per-subscriber Supabase dedup remains active).'
    );
  }

  for (const [entryKey, entry] of memoryBroadcastCache.entries()) {
    const expiresAt = typeof entry === 'number' ? entry : entry?.expiresAt || 0;
    if (expiresAt <= now) memoryBroadcastCache.delete(entryKey);
  }
  const existing = memoryBroadcastCache.get(key);
  const existingExpires = typeof existing === 'number' ? existing : existing?.expiresAt || 0;
  if (existingExpires > now) {
    return {
      claimed: false,
      store: 'memory',
      durable: false,
      degraded: true,
      reason: degradedReason,
      lockToken: null,
    };
  }
  memoryBroadcastCache.set(key, { expiresAt: now + inFlightTtlMs, lockToken });
  return {
    claimed: true,
    store: 'memory',
    durable: false,
    degraded: true,
    reason: degradedReason,
    lockToken,
  };
}

export async function confirmBroadcastIdempotencyKey(
  key,
  lockToken,
  { ttlMs = 30 * 24 * 60 * 60 * 1000 } = {}
) {
  if (!key || !lockToken) return false;
  const cached = memoryBroadcastCache.get(key);
  if (cached && typeof cached === 'object' && cached.lockToken === lockToken) {
    memoryBroadcastCache.set(key, { expiresAt: Date.now() + ttlMs, lockToken });
  }

  const env = getPushEnv();
  if (!env.upstashUrl || !env.upstashToken) return false;
  try {
    const script =
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('psetex', KEYS[1], ARGV[2], 'sent') else return 0 end";
    const data = await runUpstashCommand(env, ['EVAL', script, '1', key, lockToken, String(ttlMs)], {
      attempts: 2,
      timeoutMs: 2500,
    });
    return Boolean(data?.result);
  } catch {
    return false;
  }
}

export async function releaseBroadcastIdempotencyKey(key, lockToken) {
  if (!key || !lockToken) return false;
  const cached = memoryBroadcastCache.get(key);
  if (cached && (typeof cached === 'number' || cached.lockToken === lockToken)) {
    memoryBroadcastCache.delete(key);
  }

  const env = getPushEnv();
  if (!env.upstashUrl || !env.upstashToken) return true;
  try {
    const script =
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
    await runUpstashCommand(env, ['EVAL', script, '1', key, lockToken], {
      attempts: 2,
      timeoutMs: 2500,
    });
    return true;
  } catch {
    return false;
  }
}

export function createRunTelemetry(jobName, { dryRun = false, startedAt = Date.now() } = {}) {
  return {
    jobName,
    startedAt: new Date(startedAt).toISOString(),
    completedAt: null,
    durationMs: 0,
    dryRun: Boolean(dryRun),
    status: 'ok',
    recordsChecked: 0,
    notificationsAttempted: 0,
    notificationsDelivered: 0,
    removed: 0,
    skipped: 0,
    failed: 0,
    persistenceFailed: 0,
    duplicatesSkipped: 0,
    idempotency: null,
    errors: [],
    finalize(explicitStatus) {
      const end = Date.now();
      this.completedAt = new Date(end).toISOString();
      this.durationMs = Math.max(0, end - startedAt);
      if (explicitStatus) {
        this.status = explicitStatus;
      } else if (this.dryRun) {
        this.status = 'dry_run';
      } else if (this.failed > 0 && this.notificationsDelivered > 0) {
        this.status = 'partial';
      } else if (this.failed > 0) {
        this.status = 'failed';
      } else {
        this.status = 'ok';
      }
      return this;
    },
    recordError(message) {
      if (this.errors.length < 20) {
        this.errors.push(String(message || 'Unknown error').slice(0, 200));
      }
    },
  };
}

import { createHash, timingSafeEqual } from 'node:crypto';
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

export async function patchSubscriptionState(env, rowId, updatedSubscription) {
  const base = env.supabaseUrl.replace(/\/$/, '');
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
      body: JSON.stringify({ subscription: updatedSubscription }),
    },
    { attempts: 2, timeoutMs: 6000 }
  );
  return response.ok;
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

export async function claimBroadcastIdempotencyKey(key, { ttlMs = 30 * 24 * 60 * 60 * 1000 } = {}) {
  const env = getPushEnv();
  const now = Date.now();

  if (env.upstashUrl && env.upstashToken) {
    try {
      const base = env.upstashUrl.replace(/\/$/, '');
      const res = await fetchWithRetry(
        `${base}/set/${encodeURIComponent(key)}/1/PX/${String(ttlMs)}/NX`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.upstashToken}` },
        },
        { attempts: 2, timeoutMs: 2500 }
      );
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.result === 'OK') {
          memoryBroadcastCache.set(key, now + ttlMs);
          return { claimed: true, store: 'upstash' };
        }
        if (data?.result === null) {
          return { claimed: false, store: 'upstash' };
        }
      }
    } catch {
      // Fall through to in-memory dedup if Upstash is temporarily unreachable
    }
  }

  for (const [entryKey, expiresAt] of memoryBroadcastCache.entries()) {
    if (expiresAt <= now) memoryBroadcastCache.delete(entryKey);
  }
  const existing = memoryBroadcastCache.get(key);
  if (existing && existing > now) {
    return { claimed: false, store: 'memory' };
  }
  memoryBroadcastCache.set(key, now + ttlMs);
  return { claimed: true, store: 'memory' };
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
    duplicatesSkipped: 0,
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

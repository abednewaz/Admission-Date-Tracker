import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotificationMock = vi.fn();
const setVapidDetailsMock = vi.fn();

vi.mock('web-push', () => ({
  default: {
    sendNotification: sendNotificationMock,
    setVapidDetails: setVapidDetailsMock,
  },
}));

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
  return res;
}

const VALID_SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/subscriber-1',
  keys: {
    p256dh: 'BOr7ExamplePublicKeyString1234567890abcdef',
    auth: 'AuthSecretKey12345',
  },
};

describe('automation push & data reliability suites', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    sendNotificationMock.mockReset();
    setVapidDetailsMock.mockReset();
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.VAPID_PUBLIC_KEY = 'BNaSH5GJZTxqUC7AqSauqQG9kRrcCc8vzBEbU8ODlUCG8AjoFD3SM26vktop2n6BGUROuH5sRvp7Y9IRupYud58';
    process.env.VAPID_PRIVATE_KEY = 'test-private-key';
    process.env.PUSH_BROADCAST_SECRET = 'super-secret-admin-token-123';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    (globalThis as Record<string, unknown>).__adtBroadcastDedup = new Map();
    (globalThis as Record<string, unknown>).__adtMemorySubscriptions = new Map();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
  });

  it('push-daily enforces auth, respects dryRun, deduplicates same-day sends, and prunes 410 endpoints', async () => {
    const { default: pushDailyHandler, dateOnlyInDhaka } = await import('../../../api/push-daily.js');
    const todayStr = dateOnlyInDhaka();

    const rows = [
      {
        id: 'row-already-sent',
        endpoint: 'https://fcm.googleapis.com/fcm/send/already-sent',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/already-sent',
          keys: VALID_SUB.keys,
          markedUniversities: ['DU'],
          sentDailyDate: todayStr,
        },
      },
      {
        id: 'row-active',
        endpoint: VALID_SUB.endpoint,
        subscription: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['BRAC University'],
        },
      },
      {
        id: 'row-expired',
        endpoint: 'https://fcm.googleapis.com/fcm/send/expired-1',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/expired-1',
          keys: VALID_SUB.keys,
          markedUniversities: [],
        },
      },
    ];

    const patchCalls: Array<{ url: string; body: unknown }> = [];
    const deleteCalls: string[] = [];

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (target.includes('/rest/v1/push_subscriptions') && method === 'GET') {
        return new Response(JSON.stringify(rows), { status: 200 });
      }
      if (target.includes('/rest/v1/push_subscriptions') && method === 'PATCH') {
        patchCalls.push({ url: target, body: JSON.parse(String(init?.body || '{}')) });
        return new Response(null, { status: 204 });
      }
      if (target.includes('/rest/v1/push_subscriptions') && method === 'DELETE') {
        deleteCalls.push(target);
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const exams = [
      {
        id: 'brac-1',
        universityName: 'BRAC University',
        unit: 'Undergraduate',
        admissionType: 'Private',
        examDate: '2027-02-10',
      },
    ];

    // 1) Unauthorized check
    const unauthRes = makeMockRes();
    await pushDailyHandler({ method: 'POST', headers: {}, body: { exams } }, unauthRes);
    expect(unauthRes.getStatus()).toBe(401);

    // 2) Safe dry-run must send zero push notifications and zero mutations
    const dryRes = makeMockRes();
    await pushDailyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: { exams, dryRun: true },
      },
      dryRes
    );
    expect(dryRes.getStatus()).toBe(200);
    const dryBody = dryRes.getBody() as Record<string, unknown>;
    expect(dryBody.ok).toBe(true);
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.duplicatesSkipped).toBe(1);
    expect(dryBody.sent).toBe(2);
    expect(sendNotificationMock).not.toHaveBeenCalled();
    expect(patchCalls.length).toBe(0);
    expect(deleteCalls.length).toBe(0);

    // 3) Live send: row-active succeeds -> PATCH sentDailyDate; row-expired 410 -> DELETE; row-already-sent skipped
    sendNotificationMock.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.includes('expired-1')) {
        const err = new Error('Gone') as Error & { statusCode?: number };
        err.statusCode = 410;
        throw err;
      }
      return {};
    });

    const liveRes = makeMockRes();
    await pushDailyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: { exams },
      },
      liveRes
    );
    expect(liveRes.getStatus()).toBe(200);
    const liveBody = liveRes.getBody() as Record<string, unknown>;
    expect(liveBody.sent).toBe(1);
    expect(liveBody.removed).toBe(1);
    expect(liveBody.duplicatesSkipped).toBe(1);
    expect(liveBody.failed).toBe(0);
    expect(patchCalls.length).toBe(1);
    expect((patchCalls[0].body as { subscription: { sentDailyDate?: string } }).subscription.sentDailyDate).toBe(todayStr);
    expect(deleteCalls.length).toBe(1);
    expect(deleteCalls[0]).toContain('row-expired');
  });

  it('push-exam-reminders skips court-suspended public exams, prunes stale sent keys, and respects thresholds', async () => {
    const { default: examHandler } = await import('../../../api/push-exam-reminders.js');
    const inTwoHours = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const dhakaParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(inTwoHours);
    const getPart = (type: string) => dhakaParts.find((p) => p.type === type)?.value || '00';
    const examDate = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const examTime = `${getPart('hour')}:${getPart('minute')}`;

    const staleIso = new Date(Date.now() - 60 * 86400000).toISOString();
    const rows = [
      {
        id: 'sub-1',
        endpoint: VALID_SUB.endpoint,
        subscription: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['BRAC University', 'Dhaka University'],
          sentExamNotifications: {
            'old-exam-24h': staleIso,
          },
        },
      },
    ];

    let patchedSubscription: Record<string, unknown> | null = null;
    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') return new Response(JSON.stringify(rows), { status: 200 });
      if (method === 'PATCH') {
        patchedSubscription = JSON.parse(String(init?.body || '{}')).subscription;
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    sendNotificationMock.mockResolvedValue({});

    const exams = [
      {
        id: 'brac-soon',
        universityName: 'BRAC University',
        unit: 'Undergraduate',
        admissionType: 'Private',
        examDate,
        examTime,
      },
      {
        id: 'du-suspended',
        universityName: 'Dhaka University',
        unit: 'A Unit',
        admissionType: 'Public',
        examDate,
        examTime,
      },
    ];
    const systemStatus = {
      courtAdmissionSuspension: {
        active: true,
        effectiveFrom: '2025-01-01',
        through: '2028-12-31',
      },
    };

    const res = makeMockRes();
    await examHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: { exams, systemStatus },
      },
      res
    );

    expect(res.getStatus()).toBe(200);
    const body = res.getBody() as Record<string, unknown>;
    expect(body.sent).toBe(1); // Only BRAC sent; DU skipped due to court suspension
    expect(patchedSubscription).not.toBeNull();
    const sentMap = (patchedSubscription as unknown as { sentExamNotifications: Record<string, string> })
      .sentExamNotifications;
    expect(sentMap['brac-soon-24h']).toBeTruthy();
    expect(sentMap['old-exam-24h']).toBeUndefined();
  });

  it('push-broadcast deduplicates identical broadcasts and supports secret-authenticated admin messages', async () => {
    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const rows = [
      {
        id: 'app-user',
        endpoint: VALID_SUB.endpoint,
        subscription: { endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys, isAppInstalled: true },
      },
      {
        id: 'web-user',
        endpoint: 'https://fcm.googleapis.com/fcm/send/web-2',
        subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/web-2', keys: VALID_SUB.keys, isAppInstalled: false },
      },
    ];

    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(rows), { status: 200 })) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    // Notice broadcast is deduplicated on second identical call
    const notice = {
      university: 'BUET',
      title: 'BUET 2026-27 Undergraduate Admission Schedule Updated',
      date: '2026-12-06',
      url: 'https://ugadmission.buet.ac.bd/',
    };
    const r1 = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      r1
    );
    expect(r1.getStatus()).toBe(200);
    expect((r1.getBody() as { sent: number }).sent).toBe(2);

    const r2 = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      r2
    );
    expect(r2.getStatus()).toBe(200);
    expect((r2.getBody() as { duplicate?: boolean }).duplicate).toBe(true);
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);

    // Admin maintenance broadcast with appOnly targets only installed PWA user
    const rAdmin = makeMockRes();
    await broadcastHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: {
          type: 'admin',
          title: 'App Update Available',
          body: 'Please refresh to get the latest offline admission calendar.',
          appOnly: true,
        },
      },
      rAdmin
    );
    expect(rAdmin.getStatus()).toBe(200);
    expect((rAdmin.getBody() as { sent: number; skipped: number }).sent).toBe(1);
    expect((rAdmin.getBody() as { sent: number; skipped: number }).skipped).toBe(1);
  });

  it('push-subscribe preserves sentExamNotifications, sentBroadcasts, and sentDailyDate across preference re-syncs', async () => {
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    let savedPayload: Array<{ endpoint: string; subscription: Record<string, unknown> }> = [];

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(
          JSON.stringify([
            {
              subscription: {
                endpoint: VALID_SUB.endpoint,
                keys: VALID_SUB.keys,
                sentDailyDate: '2026-12-06',
                sentExamNotifications: { 'brac-1-24h': '2026-12-05T10:00:00Z' },
                sentBroadcasts: { 'broadcast:abc123': '2026-12-05T12:00:00Z' },
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'POST') {
        savedPayload = JSON.parse(String(init?.body || '[]'));
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const res = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.7' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['BRAC University', 'BUET'],
          language: 'bn',
          isAppInstalled: true,
        },
      },
      res
    );

    expect(res.getStatus()).toBe(200);
    expect(savedPayload.length).toBe(1);
    expect(savedPayload[0].subscription.sentDailyDate).toBe('2026-12-06');
    expect(savedPayload[0].subscription.sentExamNotifications).toEqual({
      'brac-1-24h': '2026-12-05T10:00:00Z',
    });
    expect(savedPayload[0].subscription.sentBroadcasts).toEqual({
      'broadcast:abc123': '2026-12-05T12:00:00Z',
    });
    expect(savedPayload[0].subscription.language).toBe('bn');
  });

  it('push-broadcast survives serverless cold start without Redis via Supabase sentBroadcasts and reports degraded batch lock', async () => {
    const dbRows = [
      {
        id: 'sub-cold-1',
        endpoint: VALID_SUB.endpoint,
        subscription: { endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys } as Record<string, unknown>,
      },
    ];

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(JSON.stringify(dbRows), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbRows[0].subscription = body.subscription;
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const notice = {
      university: 'DU',
      title: 'DU 2026-27 Undergraduate Admission Admit Card Notice',
      date: '2026-12-06',
      url: 'https://admission.eis.du.ac.bd/',
    };

    const { default: broadcastHandler1 } = await import('../../../api/push-broadcast.js');
    const res1 = makeMockRes();
    await broadcastHandler1(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      res1
    );
    expect(res1.getStatus()).toBe(200);
    const body1 = res1.getBody() as {
      sent: number;
      idempotency: { store: string; durableBatchLock: boolean; perSubscriberDurable: boolean; degraded: boolean; reason?: string };
    };
    expect(body1.sent).toBe(1);
    expect(body1.idempotency).toEqual({
      store: 'memory',
      durableBatchLock: false,
      perSubscriberDurable: true,
      degraded: true,
      reason: 'upstash_not_configured',
    });
    expect(dbRows[0].subscription.sentBroadcasts).toBeTruthy();

    // Simulate a cold start on a completely new serverless instance with empty in-memory Map
    (globalThis as Record<string, unknown>).__adtBroadcastDedup = new Map();
    vi.resetModules();
    const { default: broadcastHandler2 } = await import('../../../api/push-broadcast.js');
    const res2 = makeMockRes();
    await broadcastHandler2(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      res2
    );
    expect(res2.getStatus()).toBe(200);
    const body2 = res2.getBody() as { duplicate?: boolean; sent: number; duplicatesSkipped?: number };
    expect(body2.duplicate).toBe(true);
    expect(body2.sent).toBe(0);
    expect(body2.duplicatesSkipped).toBe(1);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('push-broadcast releases idempotency lock on 502 load failure and uses Upstash atomic SET/EVAL when configured', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';

    const upstashCommands: string[][] = [];
    let failSupabase = true;
    const rows = [
      {
        id: 'up-1',
        endpoint: VALID_SUB.endpoint,
        subscription: { endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys },
      },
    ];

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('https://upstash.example.com')) {
        const cmd = JSON.parse(String(init?.body || '[]')) as string[];
        upstashCommands.push(cmd);
        if (cmd[0] === 'SET') return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
        if (cmd[0] === 'EVAL') return new Response(JSON.stringify({ result: 1 }), { status: 200 });
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      const method = init?.method || 'GET';
      if (method === 'GET') {
        if (failSupabase) return new Response('DB timeout', { status: 503 });
        return new Response(JSON.stringify(rows), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const notice = {
      university: 'RU',
      title: 'RU 2026-27 Undergraduate Admission Schedule Notice',
      date: '2026-12-06',
      url: 'https://admission.ru.ac.bd/',
    };

    // First attempt fails loading subscriptions -> lock must be released via Lua DEL
    const resErr = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      resErr
    );
    expect(resErr.getStatus()).toBe(502);
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('del'"))).toBe(true);

    // Retry succeeds -> lock claimed via SET NX and extended via Lua PSETEX with durableBatchLock=true
    failSupabase = false;
    (globalThis as Record<string, unknown>).__adtBroadcastDedup = new Map();
    const resOk = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      resOk
    );
    expect(resOk.getStatus()).toBe(200);
    const bodyOk = resOk.getBody() as {
      sent: number;
      failed: number;
      persistenceFailed: number;
      idempotency: { store: string; durableBatchLock: boolean; degraded: boolean };
    };
    expect(bodyOk.sent).toBe(1);
    expect(bodyOk.failed).toBe(0);
    expect(bodyOk.persistenceFailed).toBe(0);
    expect(bodyOk.idempotency.store).toBe('upstash');
    expect(bodyOk.idempotency.durableBatchLock).toBe(true);
    expect(bodyOk.idempotency.degraded).toBe(false);
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('psetex'"))).toBe(true);
  });

  it('push-broadcast treats Supabase PATCH failure after Web Push delivery as failed and releases batch lock', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';

    const upstashCommands: string[][] = [];
    const rows = [
      {
        id: 'persist-fail-1',
        endpoint: VALID_SUB.endpoint,
        subscription: { endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys },
      },
    ];

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('https://upstash.example.com')) {
        const cmd = JSON.parse(String(init?.body || '[]')) as string[];
        upstashCommands.push(cmd);
        if (cmd[0] === 'SET') return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
        if (cmd[0] === 'EVAL') return new Response(JSON.stringify({ result: 1 }), { status: 200 });
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      const method = init?.method || 'GET';
      if (method === 'GET') return new Response(JSON.stringify(rows), { status: 200 });
      if (method === 'PATCH') return new Response('Supabase write timeout', { status: 503 });
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const res = makeMockRes();
    await broadcastHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: {
          university: 'JU',
          title: 'JU 2026-27 Undergraduate Admission Schedule Notice',
          date: '2026-12-06',
          url: 'https://ju-admission.org/',
        },
      },
      res
    );

    expect(res.getStatus()).toBe(502);
    const body = res.getBody() as {
      ok: boolean;
      sent: number;
      failed: number;
      persistenceFailed: number;
      telemetry: { status: string; failed: number; persistenceFailed: number; errors: string[] };
    };
    expect(body.ok).toBe(false);
    expect(body.sent).toBe(1);
    expect(body.failed).toBe(1);
    expect(body.persistenceFailed).toBe(1);
    expect(body.telemetry.status).toBe('partial');
    expect(body.telemetry.errors.some((e) => e.includes('persist broadcast dedup state'))).toBe(true);
    // Lock MUST be released (DEL) and NEVER confirmed (PSETEX)
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('del'"))).toBe(true);
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('psetex'"))).toBe(false);
  });

  it('push-broadcast handles mixed subscribers, preserves persisted dedup, releases lock, and skips already-persisted users on retry', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';

    const upstashCommands: string[][] = [];
    const subA = 'https://fcm.googleapis.com/fcm/send/sub-a';
    const subB = 'https://fcm.googleapis.com/fcm/send/sub-b';
    const subC = 'https://fcm.googleapis.com/fcm/send/sub-c';
    const dbMap = new Map<string, Record<string, unknown>>([
      ['sub-a', { endpoint: subA, keys: VALID_SUB.keys }],
      ['sub-b', { endpoint: subB, keys: VALID_SUB.keys }],
      ['sub-c', { endpoint: subC, keys: VALID_SUB.keys }],
    ]);

    let failPatchForB = true;
    let failPushForC = true;

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('https://upstash.example.com')) {
        const cmd = JSON.parse(String(init?.body || '[]')) as string[];
        upstashCommands.push(cmd);
        if (cmd[0] === 'SET') return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
        if (cmd[0] === 'EVAL') return new Response(JSON.stringify({ result: 1 }), { status: 200 });
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }

      const method = init?.method || 'GET';
      const idMatch = target.match(/id=eq\.([^&]+)/);
      const rowId = idMatch ? decodeURIComponent(idMatch[1]) : null;

      if (method === 'GET') {
        if (rowId) {
          const rowSub = dbMap.get(rowId);
          return new Response(JSON.stringify(rowSub ? [{ id: rowId, subscription: rowSub }] : []), { status: 200 });
        }
        const all = [...dbMap.entries()].map(([id, subscription]) => ({
          id,
          endpoint: subscription.endpoint,
          subscription,
        }));
        return new Response(JSON.stringify(all), { status: 200 });
      }
      if (method === 'PATCH' && rowId) {
        if (rowId === 'sub-b' && failPatchForB) {
          return new Response('PATCH failed for sub-b', { status: 500 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbMap.set(rowId, payload.subscription);
        return new Response(JSON.stringify([{ id: rowId }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const deliveredEndpointsAttempt1: string[] = [];
    const deliveredEndpointsAttempt2: string[] = [];
    let attemptPhase = 1;
    sendNotificationMock.mockImplementation(async (sub: { endpoint: string }) => {
      if (attemptPhase === 1) deliveredEndpointsAttempt1.push(sub.endpoint);
      else deliveredEndpointsAttempt2.push(sub.endpoint);

      if (sub.endpoint === subC && failPushForC) {
        const err = new Error('Push gateway 503') as Error & { statusCode?: number };
        err.statusCode = 503;
        throw err;
      }
      return {};
    });

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const notice = {
      university: 'CU',
      title: 'CU 2026-27 Undergraduate Admission Schedule Notice',
      date: '2026-12-06',
      url: 'https://admission.cu.ac.bd/',
    };

    // Attempt 1: sub-a succeeds+persists, sub-b delivers+PATCH fails, sub-c push fails
    const r1 = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      r1
    );
    expect(r1.getStatus()).toBe(502);
    const b1 = r1.getBody() as { ok: boolean; sent: number; failed: number; persistenceFailed: number; broadcastKey: string };
    expect(b1.ok).toBe(false);
    expect(b1.sent).toBe(2);
    expect(b1.failed).toBe(2);
    expect(b1.persistenceFailed).toBe(1);
    expect((dbMap.get('sub-a')?.sentBroadcasts as Record<string, string>)?.[b1.broadcastKey]).toBeTruthy();
    expect(dbMap.get('sub-b')?.sentBroadcasts).toBeUndefined();
    expect(dbMap.get('sub-c')?.sentBroadcasts).toBeUndefined();
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('del'"))).toBe(true);
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('psetex'"))).toBe(false);

    // Attempt 2 (retry): sub-a must be skipped; sub-b and sub-c succeed+persist; lock confirmed via PSETEX
    attemptPhase = 2;
    failPatchForB = false;
    failPushForC = false;
    upstashCommands.length = 0;

    const r2 = makeMockRes();
    await broadcastHandler(
      { method: 'POST', headers: { authorization: 'Bearer super-secret-admin-token-123' }, body: notice },
      r2
    );
    expect(r2.getStatus()).toBe(200);
    const b2 = r2.getBody() as {
      ok: boolean;
      sent: number;
      duplicatesSkipped: number;
      failed: number;
      persistenceFailed: number;
    };
    expect(b2.ok).toBe(true);
    expect(b2.sent).toBe(2);
    expect(b2.duplicatesSkipped).toBe(1);
    expect(b2.failed).toBe(0);
    expect(b2.persistenceFailed).toBe(0);
    expect(deliveredEndpointsAttempt2).not.toContain(subA);
    expect(deliveredEndpointsAttempt2).toContain(subB);
    expect(deliveredEndpointsAttempt2).toContain(subC);
    expect(upstashCommands.some((cmd) => cmd[0] === 'EVAL' && cmd[1].includes("call('psetex'"))).toBe(true);
  });

  it('push-broadcast preserves concurrent preference updates via fresh re-read and updatedAt CAS merge', async () => {
    let dbState: Record<string, unknown> = {
      endpoint: VALID_SUB.endpoint,
      keys: VALID_SUB.keys,
      markedUniversities: ['DU'],
      language: 'en',
      updatedAt: '2026-12-06T01:00:00Z',
    };
    let getCount = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (method === 'GET') {
        getCount++;
        if (getCount === 1) {
          // Initial loadAllSubscriptions sees stale preferences
          return new Response(
            JSON.stringify([{ id: 'cas-1', endpoint: VALID_SUB.endpoint, subscription: { ...dbState } }]),
            { status: 200 }
          );
        }
        if (getCount === 2) {
          // Return initial state on first merge read, then simulate concurrent push-subscribe right before PATCH
          const snapshot = { ...dbState };
          dbState = {
            ...dbState,
            markedUniversities: ['DU', 'BUET'],
            language: 'bn',
            updatedAt: '2026-12-06T01:00:05Z',
          };
          return new Response(JSON.stringify([{ id: 'cas-1', subscription: snapshot }]), { status: 200 });
        }
        // Retry merge read gets latest concurrent preferences
        return new Response(JSON.stringify([{ id: 'cas-1', subscription: { ...dbState } }]), { status: 200 });
      }

      if (method === 'PATCH') {
        const expectedUpdatedAt = new URL(target).searchParams.get('subscription->>updatedAt');
        if (expectedUpdatedAt !== `eq.${String(dbState.updatedAt)}`) {
          // Optimistic concurrency guard prevents overwriting newer preferences
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbState = payload.subscription;
        return new Response(JSON.stringify([{ id: 'cas-1' }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const res = makeMockRes();
    await broadcastHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: {
          university: 'SUST',
          title: 'SUST 2026-27 Undergraduate Admission Schedule Notice',
          date: '2026-12-06',
          url: 'https://admission.sust.edu/',
        },
      },
      res
    );

    expect(res.getStatus()).toBe(200);
    const body = res.getBody() as { ok: boolean; broadcastKey: string; persistenceFailed: number };
    expect(body.ok).toBe(true);
    expect(body.persistenceFailed).toBe(0);
    // Concurrent preference updates MUST be preserved alongside new sentBroadcasts key
    expect(dbState.markedUniversities).toEqual(['DU', 'BUET']);
    expect(dbState.language).toBe('bn');
    expect(dbState.updatedAt).toBe('2026-12-06T01:00:05Z');
    expect((dbState.sentBroadcasts as Record<string, string>)?.[body.broadcastKey]).toBeTruthy();
  });

  it('dataService preserves snapshot timestamp instead of synthesizing fake current time on fallback', async () => {
    const dataService = await import('../../../server/dataService.ts');
    dataService.resetDataServiceCache();

    globalThis.fetch = vi.fn(async () => new Response('Upstream Down', { status: 503 })) as typeof fetch;
    const payload = await dataService.getAdmissionData(true);

    expect(payload.source).toBe('snapshot');
    expect(payload.exams.length).toBeGreaterThan(0);
    expect(payload.fetchedAt).toBeTruthy();
    // Should match system-status lastChecked (historical verification timestamp), not current clock
    const courtStatus = payload.systemStatus.courtAdmissionSuspension as
      | { lastChecked?: string }
      | undefined;
    expect(payload.fetchedAt).toBe(courtStatus?.lastChecked);
  });
});

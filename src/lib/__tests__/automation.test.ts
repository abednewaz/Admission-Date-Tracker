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
    end(chunk?: unknown) {
      if (chunk !== undefined) body = chunk;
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
        return new Response(JSON.stringify([{ id: 'row-active' }]), { status: 200 });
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
        return new Response(JSON.stringify([{ id: 'sub-1' }]), { status: 200 });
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

  it('push-subscribe preserves sentExamNotifications, sentBroadcasts, and sentDailyDate via CAS merge without merge-duplicates upsert', async () => {
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    const dbRow: { id: string; endpoint: string; subscription: Record<string, unknown> } = {
      id: 'sub-existing-1',
      endpoint: VALID_SUB.endpoint,
      subscription: {
        endpoint: VALID_SUB.endpoint,
        keys: VALID_SUB.keys,
        sentDailyDate: '2026-12-06',
        sentExamNotifications: { 'brac-1-24h': '2026-12-05T10:00:00Z' },
        sentBroadcasts: { 'broadcast:abc123': '2026-12-05T12:00:00Z' },
        updatedAt: '2026-12-05T12:00:00.000Z',
      },
    };
    let postCalls = 0;
    let patchFilter = '';

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(JSON.stringify([dbRow]), { status: 200 });
      }
      if (method === 'POST') {
        postCalls++;
        return new Response('', { status: 201 });
      }
      if (method === 'PATCH') {
        patchFilter = target;
        const expectedUpdatedAt = new URL(target).searchParams.get('subscription->>updatedAt');
        if (expectedUpdatedAt !== `eq.${String(dbRow.subscription.updatedAt)}`) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbRow.subscription = payload.subscription;
        return new Response(JSON.stringify([{ id: dbRow.id }]), { status: 200 });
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
    expect(postCalls).toBe(0);
    expect(patchFilter).toContain('id=eq.sub-existing-1');
    expect(dbRow.subscription.sentDailyDate).toBe('2026-12-06');
    expect(dbRow.subscription.sentExamNotifications).toEqual({
      'brac-1-24h': '2026-12-05T10:00:00Z',
    });
    expect(dbRow.subscription.sentBroadcasts).toEqual({
      'broadcast:abc123': '2026-12-05T12:00:00Z',
    });
    expect(dbRow.subscription.markedUniversities).toEqual(['BRAC University', 'BUET']);
    expect(dbRow.subscription.language).toBe('bn');
    expect(dbRow.subscription.isAppInstalled).toBe(true);
    expect(Date.parse(String(dbRow.subscription.updatedAt))).toBeGreaterThan(
      Date.parse('2026-12-05T12:00:00.000Z')
    );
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
      if (method === 'PATCH') return new Response(JSON.stringify([{ id: 'up-1' }]), { status: 200 });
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
    // Concurrent preference updates MUST be preserved alongside new sentBroadcasts key and monotonically newer updatedAt
    expect(dbState.markedUniversities).toEqual(['DU', 'BUET']);
    expect(dbState.language).toBe('bn');
    expect(Date.parse(String(dbState.updatedAt))).toBeGreaterThan(Date.parse('2026-12-06T01:00:05Z'));
    expect((dbState.sentBroadcasts as Record<string, string>)?.[body.broadcastKey]).toBeTruthy();
  });

  it('bidirectional race regression: broadcast-then-subscribe and subscribe-then-broadcast preserve all fields and advance updatedAt monotonically', async () => {
    const dbRow: { id: string; endpoint: string; subscription: Record<string, unknown> } = {
      id: 'bidir-1',
      endpoint: VALID_SUB.endpoint,
      subscription: {
        endpoint: VALID_SUB.endpoint,
        keys: VALID_SUB.keys,
        markedUniversities: ['DU'],
        language: 'en',
        isAppInstalled: false,
        updatedAt: '2026-12-06T00:00:00.000Z',
      },
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(JSON.stringify([{ ...dbRow, subscription: { ...dbRow.subscription } }]), { status: 200 });
      }
      if (method === 'PATCH') {
        const expectedUpdatedAt = new URL(target).searchParams.get('subscription->>updatedAt');
        const curUpdatedAt = typeof dbRow.subscription.updatedAt === 'string' ? dbRow.subscription.updatedAt : null;
        const okMatch = curUpdatedAt ? expectedUpdatedAt === `eq.${curUpdatedAt}` : expectedUpdatedAt === 'is.null';
        if (!okMatch) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbRow.subscription = payload.subscription;
        return new Response(JSON.stringify([{ id: dbRow.id }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');

    // A) Broadcast first -> updatedAt becomes T1 > T0
    const resB1 = makeMockRes();
    await broadcastHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: {
          university: 'KUET',
          title: 'KUET 2026-27 Undergraduate Admission Schedule Notice',
          date: '2026-12-06',
          url: 'https://admission.kuet.ac.bd/',
        },
      },
      resB1
    );
    expect(resB1.getStatus()).toBe(200);
    const key1 = (resB1.getBody() as { broadcastKey: string }).broadcastKey;
    const t1 = Date.parse(String(dbRow.subscription.updatedAt));
    expect(t1).toBeGreaterThan(Date.parse('2026-12-06T00:00:00.000Z'));

    // Subscribe second -> keeps broadcast key1 AND saves new prefs, updatedAt T2 > T1
    const resS1 = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['DU', 'KUET'],
          language: 'bn',
          isAppInstalled: true,
        },
      },
      resS1
    );
    expect(resS1.getStatus()).toBe(200);
    const t2 = Date.parse(String(dbRow.subscription.updatedAt));
    expect(t2).toBeGreaterThan(t1);
    expect((dbRow.subscription.sentBroadcasts as Record<string, string>)[key1]).toBeTruthy();
    expect(dbRow.subscription.markedUniversities).toEqual(['DU', 'KUET']);
    expect(dbRow.subscription.language).toBe('bn');

    // B) Subscribe update first -> updatedAt becomes T3 > T2, then second broadcast -> updatedAt T4 > T3
    const resS2 = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['DU', 'KUET', 'RUET'],
          language: 'en',
          isAppInstalled: true,
        },
      },
      resS2
    );
    expect(resS2.getStatus()).toBe(200);
    const t3 = Date.parse(String(dbRow.subscription.updatedAt));
    expect(t3).toBeGreaterThan(t2);

    const resB2 = makeMockRes();
    await broadcastHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: {
          university: 'RUET',
          title: 'RUET 2026-27 Undergraduate Admission Admit Card Notice',
          date: '2026-12-07',
          url: 'https://admission.ruet.ac.bd/',
        },
      },
      resB2
    );
    expect(resB2.getStatus()).toBe(200);
    const key2 = (resB2.getBody() as { broadcastKey: string }).broadcastKey;
    const t4 = Date.parse(String(dbRow.subscription.updatedAt));
    expect(t4).toBeGreaterThan(t3);
    expect(dbRow.subscription.markedUniversities).toEqual(['DU', 'KUET', 'RUET']);
    expect(dbRow.subscription.language).toBe('en');
    expect((dbRow.subscription.sentBroadcasts as Record<string, string>)[key1]).toBeTruthy();
    expect((dbRow.subscription.sentBroadcasts as Record<string, string>)[key2]).toBeTruthy();
  });

  it('reverse race regression: push-subscribe and push-broadcast starting from null updatedAt serialize via is.null CAS and retry without clobbering', async () => {
    // Legacy row without initial updatedAt tests the subscription->>updatedAt=is.null CAS guard!
    let dbState: Record<string, unknown> = {
      endpoint: VALID_SUB.endpoint,
      keys: VALID_SUB.keys,
      markedUniversities: ['DU'],
      language: 'en',
      sentDailyDate: '2026-12-06',
    };
    let subscribePatchAttempt = 0;

    const { default: broadcastHandler } = await import('../../../api/push-broadcast.js');
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');

    let triggeredConcurrentBroadcast = false;
    let broadcastRes: ReturnType<typeof makeMockRes> | null = null;

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(
          JSON.stringify([{ id: 'race-row-1', endpoint: VALID_SUB.endpoint, subscription: { ...dbState } }]),
          { status: 200 }
        );
      }
      if (method === 'PATCH') {
        const expectedUpdatedAt = new URL(target).searchParams.get('subscription->>updatedAt');
        // On push-subscribe's very first PATCH attempt (with updatedAt=is.null), interleave broadcast completion before PATCH hits DB!
        if (!triggeredConcurrentBroadcast && expectedUpdatedAt === 'is.null') {
          triggeredConcurrentBroadcast = true;
          broadcastRes = makeMockRes();
          await broadcastHandler(
            {
              method: 'POST',
              headers: { authorization: 'Bearer super-secret-admin-token-123' },
              body: {
                university: 'BUET',
                title: 'BUET 2026-27 Undergraduate Admission Result Notice',
                date: '2026-12-08',
                url: 'https://ugadmission.buet.ac.bd/',
              },
            },
            broadcastRes
          );
        }

        const currentUpdatedAt = typeof dbState.updatedAt === 'string' && dbState.updatedAt ? dbState.updatedAt : null;
        const matchesCas = currentUpdatedAt
          ? expectedUpdatedAt === `eq.${currentUpdatedAt}`
          : expectedUpdatedAt === 'is.null';
        subscribePatchAttempt++;

        if (!matchesCas) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbState = payload.subscription;
        return new Response(JSON.stringify([{ id: 'race-row-1' }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    sendNotificationMock.mockResolvedValue({});

    const subRes = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.20' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['DU', 'BUET', 'CKRUET'],
          language: 'bn',
          isAppInstalled: true,
        },
      },
      subRes
    );

    expect(subRes.getStatus()).toBe(200);
    expect(broadcastRes).not.toBeNull();
    expect(broadcastRes!.getStatus()).toBe(200);
    const broadcastKey = (broadcastRes!.getBody() as { broadcastKey: string }).broadcastKey;
    // Broadcast won the first CAS (attempt 1: is.null), subscribe's first PATCH conflicted (attempt 2), retry succeeded (attempt 3)
    expect(subscribePatchAttempt).toBe(3);
    expect(dbState.markedUniversities).toEqual(['DU', 'BUET', 'CKRUET']);
    expect(dbState.language).toBe('bn');
    expect(dbState.sentDailyDate).toBe('2026-12-06');
    expect((dbState.sentBroadcasts as Record<string, string>)?.[broadcastKey]).toBeTruthy();
    expect(typeof dbState.updatedAt).toBe('string');
  });

  it('push-subscribe inserts new rows without merge-duplicates and recovers from 409 duplicate-endpoint race via CAS merge', async () => {
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    let dbRow: { id: string; endpoint: string; subscription: Record<string, unknown> } | null = null;
    let simulateDuplicatePostRace = true;
    let seenPreferHeader = '';

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(
          JSON.stringify(dbRow ? [{ ...dbRow, subscription: { ...dbRow.subscription } }] : []),
          { status: 200 }
        );
      }
      if (method === 'POST') {
        const headers = (init?.headers || {}) as Record<string, string>;
        seenPreferHeader = headers.Prefer || headers.prefer || '';
        if (simulateDuplicatePostRace) {
          simulateDuplicatePostRace = false;
          // Another request created the row with server-side broadcast state right before our POST arrived
          dbRow = {
            id: 'raced-new-1',
            endpoint: VALID_SUB.endpoint,
            subscription: {
              endpoint: VALID_SUB.endpoint,
              keys: VALID_SUB.keys,
              sentBroadcasts: { 'broadcast:raced1': '2026-12-06T03:00:00Z' },
              updatedAt: '2026-12-06T03:00:00.000Z',
            },
          };
          return new Response(
            JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }),
            { status: 409 }
          );
        }
        const rows = JSON.parse(String(init?.body || '[]')) as Array<{ endpoint: string; subscription: Record<string, unknown> }>;
        dbRow = { id: 'brand-new-1', endpoint: rows[0].endpoint, subscription: rows[0].subscription };
        return new Response('', { status: 201 });
      }
      if (method === 'PATCH' && dbRow) {
        const expectedUpdatedAt = new URL(target).searchParams.get('subscription->>updatedAt');
        if (expectedUpdatedAt !== `eq.${String(dbRow.subscription.updatedAt)}`) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbRow.subscription = payload.subscription;
        return new Response(JSON.stringify([{ id: dbRow.id }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    // 1) Concurrent duplicate-endpoint 409 recovery -> re-reads raced row and merges via CAS without losing sentBroadcasts
    const resRace = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.30' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['BUET'],
          language: 'bn',
        },
      },
      resRace
    );
    expect(resRace.getStatus()).toBe(200);
    expect(seenPreferHeader).not.toContain('merge-duplicates');
    expect((dbRow!.subscription.sentBroadcasts as Record<string, string>)['broadcast:raced1']).toBeTruthy();
    expect(dbRow!.subscription.markedUniversities).toEqual(['BUET']);
    expect(dbRow!.subscription.language).toBe('bn');

    // 2) Clean brand-new insert -> POST without merge-duplicates succeeds with monotonic updatedAt
    dbRow = null;
    seenPreferHeader = '';
    const resNew = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.31' },
        body: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/brand-new-endpoint',
          keys: VALID_SUB.keys,
          markedUniversities: ['Dhaka University'],
          language: 'en',
        },
      },
      resNew
    );
    expect(resNew.getStatus()).toBe(200);
    expect(seenPreferHeader).not.toContain('merge-duplicates');
    expect(dbRow!.endpoint).toBe('https://fcm.googleapis.com/fcm/send/brand-new-endpoint');
    expect(typeof dbRow!.subscription.updatedAt).toBe('string');
  });

  it('push-subscribe returns 502 on CAS conflict exhaustion or lookup failure instead of silently overwriting state', async () => {
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    let counter = 0;

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') {
        counter++;
        return new Response(
          JSON.stringify([
            {
              id: 'conflict-forever',
              endpoint: VALID_SUB.endpoint,
              subscription: {
                endpoint: VALID_SUB.endpoint,
                keys: VALID_SUB.keys,
                updatedAt: `2026-12-06T00:00:0${counter}.000Z`,
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'PATCH') {
        // Always simulate someone else committing first
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const resConflict = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.40' },
        body: {
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
          markedUniversities: ['DU'],
        },
      },
      resConflict
    );
    expect(resConflict.getStatus()).toBe(502);
  });

  it('mergeSubscriptionState verifies 204 CAS responses and retries when no row was updated', async () => {
    let dbState: Record<string, unknown> = {
      endpoint: VALID_SUB.endpoint,
      keys: VALID_SUB.keys,
      language: 'en',
      updatedAt: '2026-12-06T01:00:00.000Z',
    };
    let patchCount = 0;
    let getCount = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') {
        getCount++;
        return new Response(JSON.stringify([{ id: 'cas-204', subscription: { ...dbState } }]), {
          status: 200,
        });
      }
      if (method === 'PATCH') {
        patchCount++;
        if (patchCount === 1) {
          // Simulate a zero-row CAS miss incorrectly surfaced as 204/no representation.
          return new Response(null, { status: 204 });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as {
          subscription: Record<string, unknown>;
        };
        dbState = payload.subscription;
        return new Response(JSON.stringify([{ id: 'cas-204' }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const { mergeSubscriptionState } = await import('../../../api/_push.js');
    const result = await mergeSubscriptionState(
      {
        supabaseUrl: 'https://example.supabase.co',
        supabaseKey: 'test-service-role-key',
      } as Parameters<typeof mergeSubscriptionState>[0],
      'cas-204',
      dbState,
      (state) => ({ ...state, sentDailyDate: '2026-12-06' })
    );

    expect(result.ok).toBe(true);
    expect(result.subscription?.sentDailyDate).toBe('2026-12-06');
    expect(patchCount).toBe(2);
    // Initial read + verification read after 204 + fresh read for the retry.
    expect(getCount).toBe(3);
    expect(dbState.sentDailyDate).toBe('2026-12-06');
  });

  it('mergeSubscriptionState confirms a 204 CAS response only after reading back its updatedAt marker', async () => {
    let dbState: Record<string, unknown> = {
      endpoint: VALID_SUB.endpoint,
      keys: VALID_SUB.keys,
      updatedAt: '2026-12-06T01:00:00.000Z',
    };

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'GET') {
        return new Response(JSON.stringify([{ id: 'cas-204-ok', subscription: { ...dbState } }]), {
          status: 200,
        });
      }
      if (method === 'PATCH') {
        const payload = JSON.parse(String(init?.body || '{}')) as {
          subscription: Record<string, unknown>;
        };
        dbState = payload.subscription;
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const { mergeSubscriptionState } = await import('../../../api/_push.js');
    const result = await mergeSubscriptionState(
      {
        supabaseUrl: 'https://example.supabase.co',
        supabaseKey: 'test-service-role-key',
      } as Parameters<typeof mergeSubscriptionState>[0],
      'cas-204-ok',
      dbState,
      (state) => ({ ...state, sentDailyDate: '2026-12-06' })
    );

    expect(result.ok).toBe(true);
    expect(result.subscription?.sentDailyDate).toBe('2026-12-06');
    expect(dbState.sentDailyDate).toBe('2026-12-06');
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

  it('api/data handler serves snapshot fallback cleanly, supports HEAD/GET, rejects POST, and parses GitHub live data', async () => {
    const { default: dataHandler } = await import('../../../api/data.js');
    const { resetDataServiceCache } = await import('../../../api/_admissionData.js');
    resetDataServiceCache();

    // 1) Method guard
    const postRes = makeMockRes();
    await dataHandler({ method: 'POST', headers: {} }, postRes);
    expect(postRes.getStatus()).toBe(405);

    // 2) Upstream outage falls back to snapshot with source='snapshot'
    globalThis.fetch = vi.fn(async () => new Response('Unavailable', { status: 503 })) as typeof fetch;
    const snapRes = makeMockRes();
    await dataHandler({ method: 'GET', headers: {} }, snapRes);
    expect(snapRes.getStatus()).toBe(200);
    const snapBody = snapRes.getBody() as { source: string; exams: unknown[]; fetchedAt: string };
    expect(snapBody.source).toBe('snapshot');
    expect(snapBody.exams.length).toBeGreaterThan(0);

    // 3) Live GitHub fetch returns source='github'
    resetDataServiceCache();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith('/data.js')) {
        return new Response(
          `window.ADMISSION_EXAMS = ${JSON.stringify([{ id: 'du-a', universityName: 'Dhaka University', unit: 'A Unit', admissionType: 'Public', examDate: '2027-01-10', examTime: '11:00 AM' }])};`,
          { status: 200 }
        );
      }
      if (target.endsWith('/notices.js')) {
        return new Response(
          `window.ADMISSION_NOTICES = ${JSON.stringify([{ id: 'n1', university: 'DU', title: 'Notice 1', date: '2026-12-09', url: 'https://admission.eis.du.ac.bd/' }])};`,
          { status: 200 }
        );
      }
      if (target.endsWith('/system-status.js')) {
        return new Response(
          `window.ADMISSION_SYSTEM_STATUS = { courtAdmissionSuspension: { active: false } };`,
          { status: 200 }
        );
      }
      if (target.endsWith('/medical-data.js')) {
        return new Response(`var publicColleges = []; var privateColleges = [];`, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const liveRes = makeMockRes();
    await dataHandler({ method: 'GET', headers: {} }, liveRes);
    expect(liveRes.getStatus()).toBe(200);
    const liveBody = liveRes.getBody() as { source: string; exams: Array<{ id: string }>; notices: Array<{ id: string }> };
    expect(liveBody.source).toBe('github');
    expect(liveBody.exams[0]?.id).toBe('du-a');
    expect(liveBody.notices[0]?.id).toBe('n1');

    // 4) HEAD request succeeds with empty body
    const headRes = makeMockRes();
    await dataHandler({ method: 'HEAD', headers: {} }, headRes);
    expect(headRes.getStatus()).toBe(200);
  });

  it('push-subscribe and reviews fail closed with 503 in production runtime when Supabase credentials are absent', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SECRET;
    process.env.FORCE_PROD_RUNTIME = 'true';

    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    const { default: reviewsHandler } = await import('../../../api/reviews.js');

    const subPost = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.55' },
        body: { endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys, markedUniversities: ['BUET'] },
      },
      subPost
    );
    expect(subPost.getStatus()).toBe(503);
    expect((subPost.getBody() as { ok: boolean; durable: boolean }).durable).toBe(false);

    const subReconcile = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.56' },
        body: { action: 'reconcile', endpoint: VALID_SUB.endpoint, keys: VALID_SUB.keys },
      },
      subReconcile
    );
    expect(subReconcile.getStatus()).toBe(503);

    const subDelete = makeMockRes();
    await subscribeHandler(
      {
        method: 'DELETE',
        headers: { 'x-forwarded-for': '203.0.113.57' },
        body: { endpoint: VALID_SUB.endpoint },
      },
      subDelete
    );
    expect(subDelete.getStatus()).toBe(503);

    const revGet = makeMockRes();
    await reviewsHandler({ method: 'GET', headers: { 'x-forwarded-for': '203.0.113.58' } }, revGet);
    expect(revGet.getStatus()).toBe(503);

    const revPost = makeMockRes();
    await reviewsHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.59' },
        body: { rating: 5, review: 'Very helpful schedule tool!', name: 'Tester' },
      },
      revPost
    );
    expect(revPost.getStatus()).toBe(503);
  });

  it('push-subscribe reconcile verifies subscription keys before returning saved markedUniversities', async () => {
    const { default: subscribeHandler } = await import('../../../api/push-subscribe.js');
    const dbRow = {
      id: 'reconcile-1',
      endpoint: VALID_SUB.endpoint,
      subscription: {
        endpoint: VALID_SUB.endpoint,
        keys: VALID_SUB.keys,
        markedUniversities: ['BUET', 'Dhaka University'],
        language: 'bn',
        preferencesSyncedAt: '2026-12-08T10:00:00.000Z',
      },
    };

    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify([dbRow]), { status: 200 })) as typeof fetch;

    const mismatchRes = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.60' },
        body: {
          action: 'reconcile',
          endpoint: VALID_SUB.endpoint,
          keys: { p256dh: VALID_SUB.keys.p256dh, auth: 'WrongAuthKey9999' },
        },
      },
      mismatchRes
    );
    expect(mismatchRes.getStatus()).toBe(200);
    expect((mismatchRes.getBody() as { found: boolean; markedUniversities?: unknown }).found).toBe(false);
    expect((mismatchRes.getBody() as { markedUniversities?: unknown }).markedUniversities).toBeUndefined();

    const matchRes = makeMockRes();
    await subscribeHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.61' },
        body: {
          action: 'reconcile',
          endpoint: VALID_SUB.endpoint,
          keys: VALID_SUB.keys,
        },
      },
      matchRes
    );
    expect(matchRes.getStatus()).toBe(200);
    expect(matchRes.getBody()).toMatchObject({
      ok: true,
      found: true,
      markedUniversities: ['BUET', 'Dhaka University'],
      language: 'bn',
      preferencesSyncedAt: '2026-12-08T10:00:00.000Z',
    });
  });

  it('push-daily classifies missing/unconfirmed preferences safely and resumes partial multi-notification delivery without duplicates', async () => {
    const { default: pushDailyHandler, dateOnlyInDhaka } = await import('../../../api/push-daily.js');
    const todayStr = dateOnlyInDhaka();

    const dbRows = new Map<string, Record<string, unknown>>([
      [
        'unknown-prefs',
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/unknown-prefs',
          keys: VALID_SUB.keys,
          // Missing markedUniversities and missing preferencesSyncedAt
        },
      ],
      [
        'confirmed-empty',
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/confirmed-empty',
          keys: VALID_SUB.keys,
          markedUniversities: [],
          preferencesSyncedAt: '2026-12-08T10:00:00.000Z',
        },
      ],
      [
        'multi-uni',
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/multi-uni',
          keys: VALID_SUB.keys,
          markedUniversities: ['DU', 'BUET'],
          preferencesSyncedAt: '2026-12-08T10:00:00.000Z',
        },
      ],
    ]);

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      const idMatch = target.match(/id=eq\.([^&]+)/);
      const rowId = idMatch ? decodeURIComponent(idMatch[1]) : null;
      if (method === 'GET') {
        if (rowId) {
          const s = dbRows.get(rowId);
          return new Response(JSON.stringify(s ? [{ id: rowId, subscription: s }] : []), { status: 200 });
        }
        const all = [...dbRows.entries()].map(([id, subscription]) => ({
          id,
          endpoint: subscription.endpoint,
          subscription,
        }));
        return new Response(JSON.stringify(all), { status: 200 });
      }
      if (method === 'PATCH' && rowId) {
        const body = JSON.parse(String(init?.body || '{}')) as { subscription: Record<string, unknown> };
        dbRows.set(rowId, body.subscription);
        return new Response(JSON.stringify([{ id: rowId }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const sentPayloads: Array<{ endpoint: string; tag: string; title: string; body: string }> = [];
    let failSecondMultiTag = true;
    sendNotificationMock.mockImplementation(async (sub: { endpoint: string }, rawPayload: string) => {
      const parsed = JSON.parse(rawPayload) as { tag: string; title: string; body: string };
      if (sub.endpoint.includes('multi-uni') && failSecondMultiTag && sentPayloads.some((p) => p.endpoint === sub.endpoint)) {
        const err = new Error('Temporary push gateway failure') as Error & { statusCode?: number };
        err.statusCode = 503;
        throw err;
      }
      sentPayloads.push({ endpoint: sub.endpoint, ...parsed });
      return {};
    });

    const exams = [
      {
        id: 'du-1',
        universityName: 'DU',
        unit: 'A Unit',
        admissionType: 'Public',
        examDate: '2027-03-01',
      },
      {
        id: 'buet-1',
        universityName: 'BUET',
        unit: 'Engineering',
        admissionType: 'Public',
        examDate: '2027-03-05',
      },
    ];

    const res1 = makeMockRes();
    await pushDailyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: { exams },
      },
      res1
    );
    expect(res1.getStatus()).toBe(502);
    const body1 = res1.getBody() as { failed: number; telemetry: { unknownPreferences: number } };
    expect(body1.failed).toBe(1);
    expect(body1.telemetry.unknownPreferences).toBe(1);

    // unknown-prefs got sync prompt, NOT "haven't marked any universities"
    const unknownNotif = sentPayloads.find((p) => p.endpoint.includes('unknown-prefs'));
    expect(unknownNotif?.tag).toBe('daily-sync-preferences');
    expect(unknownNotif?.body).not.toContain("haven't marked");

    // confirmed-empty got genuine daily-mark-reminder
    const emptyNotif = sentPayloads.find((p) => p.endpoint.includes('confirmed-empty'));
    expect(emptyNotif?.tag).toBe('daily-mark-reminder');

    // multi-uni had partial failure: sentDailyDate MUST NOT be stamped yet; sentDailyPartial records the delivered tag
    const multiStateAfter1 = dbRows.get('multi-uni') as {
      sentDailyDate?: string;
      sentDailyPartial?: { date: string; tags: string[] };
    };
    expect(multiStateAfter1.sentDailyDate).toBeUndefined();
    expect(multiStateAfter1.sentDailyPartial?.date).toBe(todayStr);
    expect(multiStateAfter1.sentDailyPartial?.tags.length).toBe(1);

    // Attempt 2: only the remaining failed tag for multi-uni is sent, then sentDailyDate is finalized
    failSecondMultiTag = false;
    sentPayloads.length = 0;
    const res2 = makeMockRes();
    await pushDailyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer super-secret-admin-token-123' },
        body: { exams },
      },
      res2
    );
    expect(res2.getStatus()).toBe(200);
    const body2 = res2.getBody() as { ok: boolean; sent: number; failed: number };
    expect(body2.ok).toBe(true);
    expect(body2.sent).toBe(1);
    expect(body2.failed).toBe(0);
    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0].endpoint).toContain('multi-uni');
    const multiStateAfter2 = dbRows.get('multi-uni') as {
      sentDailyDate?: string;
      sentDailyPartial?: unknown;
    };
    expect(multiStateAfter2.sentDailyDate).toBe(todayStr);
    expect(multiStateAfter2.sentDailyPartial).toBeUndefined();
  });

  it('applyRateLimit executes single atomic Upstash Lua EVAL command without separate PEXPIRE calls', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';

    const upstashCalls: unknown[][] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      expect(target).toBe('https://upstash.example.com');
      const command = JSON.parse(String(init?.body || '[]')) as unknown[];
      upstashCalls.push(command);
      return new Response(JSON.stringify({ result: [1, 60000] }), { status: 200 });
    }) as typeof fetch;

    const { applyRateLimit } = await import('../../../api/_rateLimit.js');
    const res = makeMockRes();
    const out = await applyRateLimit(
      { headers: { 'x-vercel-forwarded-for': '198.51.100.88' } },
      res,
      { scope: 'test-scope', limit: 10, windowMs: 60000 }
    );

    expect(out.allowed).toBe(true);
    expect(out.remaining).toBe(9);
    expect(out.store).toBe('upstash');
    expect(upstashCalls.length).toBe(1);
    expect(upstashCalls[0][0]).toBe('EVAL');
    expect(String(upstashCalls[0][1])).toContain('PEXPIRE');
  });

  it('prerender-routes generates route-specific HTML titles, canonicals, and OpenGraph URLs', async () => {
    const { renderRouteHtml } = await import('../../../scripts/prerender-routes.cjs');
    const sampleHtml = `<!doctype html><html><head><title>Home</title><meta name="description" content="Home desc" /><link rel="canonical" href="https://www.admissiontracker.site/" /><meta property="og:title" content="Home OG" /><meta property="og:description" content="Home OG Desc" /><meta property="og:url" content="https://www.admissiontracker.site/" /><meta name="twitter:title" content="Home TW" /><meta name="twitter:description" content="Home TW Desc" /><script type="application/ld+json">{"url":"https://www.admissiontracker.site/"}</script></head><body></body></html>`;
    const rendered = renderRouteHtml(sampleHtml, '/calendar', {
      title: 'University Admission Calendar 2026–27 | Admission Tracker',
      description: 'Calendar description test.',
    });
    expect(rendered).toContain('<title>University Admission Calendar 2026–27 | Admission Tracker</title>');
    expect(rendered).toContain('href="https://www.admissiontracker.site/calendar"');
    expect(rendered).toContain('property="og:url" content="https://www.admissiontracker.site/calendar"');
    expect(rendered).toContain('"https://www.admissiontracker.site/calendar"');
  });

  it('/api/monitoring-status loads live Supabase run metrics and falls back cleanly while sanitizing error text', async () => {
    const { resetDataServiceCache, sanitizeMonitoringSummary } = await import('../../../api/_admissionData.js');
    resetDataServiceCache();

    const clean = sanitizeMonitoringSummary({
      totalMonitoredUniversities: 43,
      successfullyScannedUniversities: 41,
      failedScans: 2,
      recentErrors: [{ university: 'Test', shortName: 'TST', error: 'Failed https://x.edu?token=SECRET_XYZ', at: '2026-12-15T07:00:00+06:00' }],
    });
    expect(clean.recentErrors[0].error).not.toContain('SECRET_XYZ');
    expect(clean.recentErrors[0].error).toContain('[redacted-url]');

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/rest/v1/monitoring_runs')) {
        return new Response(
          JSON.stringify([
            {
              run_key: 'run-20261215-070000',
              mode: 'autonomous-daily',
              timezone: 'Asia/Dhaka',
              status: 'ok',
              total_monitored_universities: 43,
              excluded_non_test_universities: 2,
              successfully_scanned_universities: 43,
              failed_scans: 0,
              newly_detected_circulars: 5,
              auto_published_boxes: 2,
              updated_circulars: 3,
              held_for_review: 0,
              newly_discovered_universities: 1,
              ocr_pages_processed: 12,
              duration_sec: 48.2,
              last_successful_scan_at: '2026-12-15T07:00:48+06:00',
              recent_errors: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (target.includes('/rest/v1/monitored_universities')) {
        return new Response(
          JSON.stringify([
            {
              slug: 'sust',
              name: 'SUST',
              short_name: 'SUST',
              institution_type: 'Public',
              conducts_admission_test: true,
              last_scanned_at: '2026-12-15T07:00:40+06:00',
              last_success_at: '2026-12-15T07:00:40+06:00',
              last_status: 'ok',
              last_error: null,
              admission_portal_url: 'https://admission.sust.edu.bd/',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const { default: monHandler } = await import('../../../api/monitoring-status.js');
    const res = makeMockRes();
    await monHandler({ method: 'GET', headers: {} }, res);
    expect(res.getStatus()).toBe(200);
    const body = res.getBody() as {
      source: string;
      totalMonitoredUniversities: number;
      autoPublishedBoxes: number;
      universities: Array<{ slug: string }>;
    };
    expect(body.source).toBe('supabase');
    expect(body.totalMonitoredUniversities).toBe(43);
    expect(body.autoPublishedBoxes).toBe(2);
    expect(body.universities[0].slug).toBe('sust');
  });

  it('API mapping preserves unit isolation, schedule status/type, manual overrides, and snapshot includes JU 7 boxes including C1 (T23)', async () => {
    const { loadFromGitHub, loadFromLocalSnapshot, resetDataServiceCache } = await import('../../../api/_admissionData.js');
    resetDataServiceCache();

    // 1) Local snapshot must verify all 7 JU canonical boxes (A, B, C, C1, D, E + IBA-JU)
    const snap = await loadFromLocalSnapshot();
    const juRows = (snap.exams as Array<{ universityShortName?: string; canonicalUnitKey?: string }>).filter(
      (e) => e.universityShortName === 'JU' || e.universityShortName === 'IBA-JU'
    );
    const juKeys = new Set(juRows.map((r) => r.canonicalUnitKey));
    expect(juKeys.size).toBe(7);
    expect(juKeys.has('unit_a')).toBe(true);
    expect(juKeys.has('unit_b')).toBe(true);
    expect(juKeys.has('unit_c')).toBe(true);
    expect(juKeys.has('unit_c1')).toBe(true);
    expect(juKeys.has('unit_d')).toBe(true);
    expect(juKeys.has('unit_e')).toBe(true);
    expect(juKeys.has('iba_ju')).toBe(true);

    // 2) Live Supabase admission_records merge maps additive fields cleanly
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith('/data.js')) {
        return new Response(
          `window.ADMISSION_EXAMS = ${JSON.stringify([
            {
              id: 'ju-2026-27-a',
              universityName: 'Jahangirnagar University (JU)',
              universityShortName: 'JU',
              unit: 'A Unit',
              admissionType: 'Public',
              examDate: '2027-01-10 to 2027-01-21',
            },
          ])};`,
          { status: 200 }
        );
      }
      if (target.endsWith('/notices.js')) return new Response('window.ADMISSION_NOTICES = [];', { status: 200 });
      if (target.endsWith('/medical-data.js')) return new Response('var publicColleges = []; var privateColleges = [];', { status: 200 });
      if (target.endsWith('/system-status.js')) return new Response('window.ADMISSION_SYSTEM_STATUS = {};', { status: 200 });
      if (target.includes('/rest/v1/admission_records')) {
        return new Response(
          JSON.stringify([
            {
              id: 'ju-2026-27-a',
              university_name: 'Jahangirnagar University (JU)',
              university_short_name: 'JU',
              unit: 'A Unit — Mathematical & Physical Sciences and IIT',
              canonical_unit_key: 'unit_a',
              cycle: '2026-27',
              admission_type: 'Public',
              admit_card_date: '2027-01-03',
              exam_date: '2027-01-11',
              exam_date_start: '2027-01-11',
              exam_date_end: '2027-01-11',
              exam_date_status: 'confirmed',
              exam_date_type: 'final',
              exam_shift: 'Morning Shift',
              official_url: 'https://admission.juniv.edu/',
              manual_overrides: { examDate: true },
              field_provenance: { examDate: { activeSource: 'manual', manualValue: '2027-01-11' } },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const live = await loadFromGitHub();
    const mappedA = live.exams.find((e) => e.id === 'ju-2026-27-a');
    expect(mappedA).toBeDefined();
    expect(mappedA?.canonicalUnitKey).toBe('unit_a');
    expect(mappedA?.admitCardDate).toBe('2027-01-03');
    expect(mappedA?.examDateStatus).toBe('confirmed');
    expect(mappedA?.examDateType).toBe('final');
    expect(mappedA?.examShift).toBe('Morning Shift');
    expect(mappedA?.manualOverrides?.examDate).toBe(true);
  });
});

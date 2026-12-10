import type { ExamRecord } from '../types';
import { examMoment } from './admission';
import { readStorage, STORAGE_KEYS, writeStorage } from './storage';

export const VAPID_PUBLIC_KEY =
  'BNaSH5GJZTxqUC7AqSauqQG9kRrcCc8vzBEbU8ODlUCG8AjoFD3SM26vktop2n6BGUROuH5sRvp7Y9IRupYud58';

export interface PushSyncResult {
  ok: boolean;
  endpoint?: string;
  markedCount?: number;
  error?: string;
}

export interface PushEnableResult {
  status: 'granted' | 'denied' | 'error';
  endpoint?: string;
  error?: string;
}

export interface PushSubscriptionStatus {
  supported: boolean;
  permission: NotificationPermission;
  subscribed: boolean;
  endpoint: string | null;
  needsReconcile: boolean;
}

export interface PushReconcileResult extends PushSyncResult {
  restoredMarked?: string[];
  restoredLanguage?: 'en' | 'bn';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function isStandaloneMode(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

async function getReadyRegistration(timeoutMs = 10000): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing && existing.active) return existing;

  return new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('Service worker is not active yet. Please reload the page and try again.'));
    }, timeoutMs);

    navigator.serviceWorker.ready
      .then((reg) => {
        window.clearTimeout(timer);
        resolve(reg);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

function subscriptionMatchesVapidKey(sub: PushSubscription): boolean {
  const expectedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  const currentKey = sub.options.applicationServerKey;
  const currentBytes = currentKey ? new Uint8Array(currentKey) : null;
  return Boolean(
    currentBytes &&
    currentBytes.length === expectedKey.length &&
    currentBytes.every((value, index) => value === expectedKey[index])
  );
}

async function getCurrentVapidSubscription(reg: ServiceWorkerRegistration): Promise<{
  sub: PushSubscription;
  createdNew: boolean;
}> {
  const expectedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !subscriptionMatchesVapidKey(sub)) {
    const oldEndpoint = sub.endpoint;
    if (oldEndpoint) {
      await fetch('/api/push-subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: oldEndpoint }),
      }).catch(() => {});
    }
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
    return { sub, createdNew: true };
  }
  return { sub, createdNew: false };
}

async function postSubscription(
  sub: PushSubscription,
  markedUniversities: string[],
  language?: string
): Promise<PushSyncResult> {
  const serialized = sub.toJSON();
  const payload = {
    ...serialized,
    markedUniversities,
    isAppInstalled: isStandaloneMode(),
    language: language === 'bn' ? 'bn' : 'en',
  };
  const res = await fetch('/api/push-subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    markedCount?: number;
    durable?: boolean;
  } | null;
  if (!res.ok || data?.ok === false) {
    return {
      ok: false,
      error: data?.error || `Server rejected subscription (HTTP ${res.status}).`,
    };
  }
  writeStorage(STORAGE_KEYS.vapidVersion, 'vapid-v3');
  writeStorage(STORAGE_KEYS.pushSyncedEndpoint, sub.endpoint);
  writeStorage(STORAGE_KEYS.pushUnsubscribed, '0');
  writeStorage(STORAGE_KEYS.returningUser, '1');
  return {
    ok: true,
    endpoint: sub.endpoint,
    markedCount: data?.markedCount ?? markedUniversities.length,
  };
}

export async function getPushSubscriptionStatus(): Promise<PushSubscriptionStatus> {
  const supported = isPushSupported();
  const permission: NotificationPermission =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default';

  if (!supported || permission !== 'granted') {
    return { supported, permission, subscribed: false, endpoint: null, needsReconcile: false };
  }
  if (readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') {
    return { supported, permission, subscribed: false, endpoint: null, needsReconcile: false };
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      return { supported, permission, subscribed: false, endpoint: null, needsReconcile: false };
    }
    const sub = await reg.pushManager.getSubscription();
    if (!sub || !subscriptionMatchesVapidKey(sub)) {
      return { supported, permission, subscribed: false, endpoint: null, needsReconcile: false };
    }
    const syncedEndpoint = readStorage(STORAGE_KEYS.pushSyncedEndpoint);
    return {
      supported,
      permission,
      subscribed: true,
      endpoint: sub.endpoint,
      needsReconcile: syncedEndpoint !== sub.endpoint,
    };
  } catch {
    return { supported, permission, subscribed: false, endpoint: null, needsReconcile: false };
  }
}

export async function reconcilePushPreferences(
  markedUniversities: string[],
  language?: string
): Promise<PushReconcileResult> {
  try {
    if (!isPushSupported() || Notification.permission !== 'granted') {
      return { ok: false, error: 'Notification permission is not granted.' };
    }
    if (readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') {
      return { ok: false, error: 'Notifications are unsubscribed on this device.' };
    }

    const reg = await getReadyRegistration();
    const { sub } = await getCurrentVapidSubscription(reg);
    const serialized = sub.toJSON();
    const res = await fetch('/api/push-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reconcile',
        ...serialized,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      found?: boolean;
      markedUniversities?: string[] | null;
      language?: 'en' | 'bn';
      error?: string;
    } | null;

    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        error: data?.error || `Server rejected reconcile check (HTTP ${res.status}).`,
      };
    }

    if (
      data?.found === true &&
      Array.isArray(data.markedUniversities) &&
      data.markedUniversities.length > 0 &&
      markedUniversities.length === 0
    ) {
      const restoredLang = data.language === 'bn' ? 'bn' : 'en';
      const syncBack = await postSubscription(sub, data.markedUniversities, restoredLang);
      if (!syncBack.ok) {
        return syncBack;
      }
      return {
        ...syncBack,
        restoredMarked: data.markedUniversities,
        restoredLanguage: restoredLang,
      };
    }

    return await postSubscription(sub, markedUniversities, language);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reconcile notification preferences.',
    };
  }
}

export async function syncPushPreferences(
  markedUniversities: string[],
  options?: { force?: boolean; language?: string }
): Promise<PushSyncResult> {
  try {
    if (!isPushSupported() || Notification.permission !== 'granted') {
      return { ok: false, error: 'Notification permission is not granted.' };
    }
    if (!options?.force && readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') {
      return { ok: false, error: 'Notifications are unsubscribed on this device.' };
    }
    const reg = await getReadyRegistration();
    const { sub } = await getCurrentVapidSubscription(reg);
    return await postSubscription(sub, markedUniversities, options?.language);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not synchronize notification preferences.',
    };
  }
}

export async function enablePushNotifications(
  markedUniversities: string[],
  language?: string
): Promise<PushEnableResult> {
  if (!isPushSupported()) {
    return { status: 'error', error: 'Push notifications are not supported on this browser.' };
  }
  try {
    const permission =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        status: permission === 'denied' ? 'denied' : 'error',
        error: permission === 'denied' ? 'Notification permission was denied.' : 'Notification prompt was dismissed.',
      };
    }

    const reg = await getReadyRegistration();
    const { sub, createdNew } = await getCurrentVapidSubscription(reg);
    const syncRes = await postSubscription(sub, markedUniversities, language);
    if (!syncRes.ok) {
      if (createdNew) {
        await sub.unsubscribe().catch(() => {});
      }
      return { status: 'error', error: syncRes.error || 'Could not register push subscription on server.' };
    }
    return { status: 'granted', endpoint: syncRes.endpoint };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Could not activate notifications.',
    };
  }
}

export async function disablePushNotifications(): Promise<{ ok: boolean; error?: string }> {
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || readStorage(STORAGE_KEYS.pushSyncedEndpoint);

    if (endpoint) {
      const res = await fetch('/api/push-subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        return {
          ok: false,
          error: data?.error || `Could not remove server subscription (HTTP ${res.status}).`,
        };
      }
    }

    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    writeStorage(STORAGE_KEYS.pushUnsubscribed, '1');
    writeStorage(STORAGE_KEYS.pushSyncedEndpoint, '');
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not unsubscribe right now.',
    };
  }
}

export async function checkLocalExamNotifications(exams: ExamRecord[], markedUniversities: string[]): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  if (readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') return;

  const now = Date.now();
  let sent: Record<string, number> = {};
  try {
    sent = JSON.parse(readStorage(STORAGE_KEYS.sentNotifications) || '{}');
  } catch {
    sent = {};
  }

  let reg: ServiceWorkerRegistration | undefined;
  try {
    reg = await navigator.serviceWorker.getRegistration();
  } catch {
    return;
  }
  if (!reg) return;

  // The server-side hourly job handles subscribed users even when the app is closed.
  if (await reg.pushManager.getSubscription()) return;

  const thresholds = [
    { suffix: '7d', ms: 604800000, label: 'Exam in 1 week' },
    { suffix: '2d', ms: 172800000, label: 'Exam in 2 days' },
    { suffix: '24h', ms: 86400000, label: 'Exam tomorrow' },
    { suffix: '1h', ms: 3600000, label: 'Exam in about 1 hour' },
  ];

  const sentMaxAgeMs = 60 * 24 * 60 * 60 * 1000;
  let changed = false;
  for (const [k, ts] of Object.entries(sent)) {
    if (typeof ts !== 'number' || now - ts > sentMaxAgeMs) {
      delete sent[k];
      changed = true;
    }
  }

  for (const e of exams) {
    if (!markedUniversities.includes(e.universityName) || e.courtSuspended) continue;
    const d = examMoment(e);
    if (!d) continue;
    const diff = d.getTime() - now;
    if (diff <= 0) continue;
    for (const t of thresholds) {
      const key = `${e.id}-${t.suffix}`;
      if (diff <= t.ms && !sent[key]) {
        sent[key] = now;
        changed = true;
        try {
          await reg.showNotification('Admission Tracker', {
            body: `${t.label}: ${e.universityName} — ${e.unit}`,
            icon: '/icon-192.png?v=8',
            badge: '/icon-192.png?v=8',
            tag: key,
            data: { url: '/calendar' },
          });
        } catch {
          // Ignore notification permission edge failures
        }
      }
    }
  }

  if (changed) {
    writeStorage(STORAGE_KEYS.sentNotifications, JSON.stringify(sent));
  }
}

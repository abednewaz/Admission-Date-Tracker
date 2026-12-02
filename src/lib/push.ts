import type { ExamRecord } from '../types';
import { examMoment } from './admission';
import { readStorage, STORAGE_KEYS, writeStorage } from './storage';

export const VAPID_PUBLIC_KEY =
  'BNaSH5GJZTxqUC7AqSauqQG9kRrcCc8vzBEbU8ODlUCG8AjoFD3SM26vktop2n6BGUROuH5sRvp7Y9IRupYud58';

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

async function getCurrentVapidSubscription(reg: ServiceWorkerRegistration): Promise<PushSubscription> {
  const expectedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const currentKey = sub.options.applicationServerKey;
    const currentBytes = currentKey ? new Uint8Array(currentKey) : null;
    const matches = Boolean(
      currentBytes &&
      currentBytes.length === expectedKey.length &&
      currentBytes.every((value, index) => value === expectedKey[index])
    );
    if (!matches) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
  }
  return sub;
}

export async function syncPushPreferences(markedUniversities: string[]): Promise<boolean> {
  try {
    if (!isPushSupported() || Notification.permission !== 'granted') return false;
    const reg = await navigator.serviceWorker.ready;
    const sub = await getCurrentVapidSubscription(reg);
    const payload = {
      ...sub.toJSON(),
      markedUniversities,
      isAppInstalled: isStandaloneMode(),
    };
    const res = await fetch('/api/push-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) writeStorage(STORAGE_KEYS.vapidVersion, 'vapid-v3');
    return res.ok;
  } catch {
    return false;
  }
}

export async function enablePushNotifications(markedUniversities: string[]): Promise<'granted' | 'denied' | 'error'> {
  if (!isPushSupported()) return 'error';
  try {
    const permission =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      return permission === 'denied' ? 'denied' : 'error';
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await getCurrentVapidSubscription(reg);
    const payload = {
      ...sub.toJSON(),
      markedUniversities,
      isAppInstalled: isStandaloneMode(),
    };
    const res = await fetch('/api/push-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return 'error';
    writeStorage(STORAGE_KEYS.vapidVersion, 'vapid-v3');
    writeStorage(STORAGE_KEYS.returningUser, '1');
    return 'granted';
  } catch {
    return 'error';
  }
}

export async function checkLocalExamNotifications(exams: ExamRecord[], markedUniversities: string[]): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  const now = Date.now();
  let sent: Record<string, number> = {};
  try {
    sent = JSON.parse(readStorage(STORAGE_KEYS.sentNotifications) || '{}');
  } catch {
    sent = {};
  }

  let reg: ServiceWorkerRegistration | null = null;
  try {
    reg = await navigator.serviceWorker.ready;
  } catch {
    return;
  }

  // The server-side hourly job handles subscribed users even when the app is closed.
  if (await reg.pushManager.getSubscription()) return;

  const thresholds = [
    { suffix: '7d', ms: 604800000, label: 'Exam in 1 week' },
    { suffix: '2d', ms: 172800000, label: 'Exam in 2 days' },
    { suffix: '24h', ms: 86400000, label: 'Exam tomorrow' },
    { suffix: '1h', ms: 3600000, label: 'Exam in about 1 hour' },
  ];

  let changed = false;
  for (const e of exams) {
    if (!markedUniversities.includes(e.universityName)) continue;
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
            icon: '/icon-192.png',
            badge: '/icon-192.png',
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

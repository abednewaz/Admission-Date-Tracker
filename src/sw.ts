export {};

interface ManifestEntry {
  url: string;
  revision: string | null;
}

interface SWExtendableEvent extends Event {
  waitUntil(f: Promise<unknown>): void;
}

interface SWFetchEvent extends SWExtendableEvent {
  request: Request;
  respondWith(r: Promise<Response> | Response): void;
}

interface SWPushEvent extends SWExtendableEvent {
  data?: {
    json(): unknown;
  } | null;
}

interface SWNotificationEvent extends SWExtendableEvent {
  notification: Notification;
}

interface SWClient {
  url?: string;
  focus?: () => Promise<SWClient>;
  navigate?: (url: string) => Promise<SWClient | null>;
  postMessage?: (message: unknown) => void;
}

interface SWMessageEvent extends Event {
  data?: unknown;
}

interface SWScope {
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
    matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SWClient[]>;
    openWindow?(url: string): Promise<SWClient | null>;
  };
  registration: ServiceWorkerRegistration;
  addEventListener(type: 'install' | 'activate', listener: (event: SWExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: SWFetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: SWMessageEvent) => void): void;
  addEventListener(type: 'push', listener: (event: SWPushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: SWNotificationEvent) => void): void;
}

declare global {
  interface Window {
    __WB_MANIFEST?: Array<ManifestEntry | string>;
  }
}

const sw = self as unknown as SWScope;

const CACHE_NAME = 'adt-sw-v9';
const PRECACHE_URLS = Array.from(
  new Set(
    (self.__WB_MANIFEST || [])
      .map((entry) => (typeof entry === 'string' ? entry : entry.url))
      .filter(Boolean)
      .map((url) => (url.startsWith('/') ? url : `/${url}`))
  )
);

function resolveSafeTargetUrl(rawUrl: unknown): URL {
  try {
    const parsed = new URL(typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : '/', self.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed;
    }
  } catch {
    // Fallback to home on malformed notification URL
  }
  return new URL('/', self.location.origin);
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          const response = await fetch(new Request(url, { cache: 'reload' }));
          if (response.ok) {
            await cache.put(url, response);
          }
        })
      );
      const clientList = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      if (!sw.registration.active || clientList.length === 0) {
        await sw.skipWaiting();
      }
    })()
  );
});

sw.addEventListener('message', (event) => {
  const payload = event.data as { type?: unknown } | null;
  if (payload && payload.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
  }
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => sw.clients.claim())
      .then(async () => {
        const clientList = await sw.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientList) {
          client.postMessage?.({
            type: 'ADT_SW_UPDATED',
            version: CACHE_NAME,
          });
        }
      })
  );
});

sw.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept or cache Vite dev-server modules / HMR client
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname === '/dev-sw.js'
  ) {
    return;
  }

  // Network-first for live API data, snapshot, manifest updates, and HTML navigation
  const isApi = url.pathname.startsWith('/api/');
  const isCacheableNetworkFirst =
    url.pathname === '/data/snapshot.json' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/manifest.json' ||
    event.request.mode === 'navigate';

  if (isApi || isCacheableNetworkFirst) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (!isApi && res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            const normalized = url.pathname.replace(/\/+$/, '') || '/';
            if (normalized !== '/') {
              const routeHtml = await caches.match(`${normalized}/index.html`);
              if (routeHtml) return routeHtml;
            }
            const rootHtml = (await caches.match('/index.html')) || (await caches.match('/'));
            if (rootHtml) return rootHtml;
          }
          return Response.error();
        })
    );
    return;
  }

  // Immutable Vite hashed build chunks under /assets/ can be served strictly cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // Unhashed static assets (icons, logos, favicons) use Stale-While-Revalidate and respect query versions
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkPromise = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached || Response.error());

      return cached || networkPromise;
    })
  );
});

sw.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; url?: string; tag?: string } = {};
  try {
    data = event.data ? (event.data.json() as typeof data) : {};
  } catch {
    data = {};
  }
  const title = data.title || 'Admission Tracker';
  const options: NotificationOptions = {
    body: data.body || 'A new admission notice is available.',
    icon: '/icon-192.png?v=8',
    badge: '/icon-192.png?v=8',
    tag: data.tag || 'admission-notice',
    data: { url: data.url || '/' },
  };
  event.waitUntil(sw.registration.showNotification(title, options));
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = resolveSafeTargetUrl((event.notification.data as { url?: string } | undefined)?.url);
  const sameOrigin = target.origin === self.location.origin;

  event.waitUntil(
    (async () => {
      if (sameOrigin) {
        const clientList = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const sameOriginClient = clientList.find((c) => {
          if (!c.url) return true;
          try {
            return new URL(c.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });
        if (sameOriginClient) {
          let activeClient: SWClient | null = sameOriginClient;
          if (sameOriginClient.url !== target.href && typeof sameOriginClient.navigate === 'function') {
            try {
              activeClient = (await sameOriginClient.navigate(target.href)) || sameOriginClient;
            } catch {
              activeClient = sameOriginClient;
            }
          }
          activeClient?.postMessage?.({
            type: 'ADT_NAVIGATE',
            url: target.pathname + target.search + target.hash,
          });
          if (activeClient?.focus) {
            return activeClient.focus();
          }
        }
      }

      if (sw.clients.openWindow) {
        return sw.clients.openWindow(target.href);
      }
      return undefined;
    })()
  );
});

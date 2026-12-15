import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getAdmissionData } from './server/dataService.ts';
import boardResultHandler from './api/board-result.js';
import monitoringStatusHandler from './api/monitoring-status.js';
import pushBroadcastHandler from './api/push-broadcast.js';
import pushDailyHandler from './api/push-daily.js';
import pushExamRemindersHandler from './api/push-exam-reminders.js';
import pushSubscribeHandler from './api/push-subscribe.js';
import reviewsHandler from './api/reviews.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && typeof err === 'object' && err !== null && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    return next(err);
  });
  app.use(express.urlencoded({ extended: true }));

  // Live admission data endpoint (GitHub raw with short cache + bundled fallback)
  app.get('/api/data', async (_req, res) => {
    try {
      const payload = await getAdmissionData();
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      res.status(200).json(payload);
    } catch (err) {
      console.error('Data service error:', err);
      res.status(500).json({ error: 'Could not load admission data.' });
    }
  });

  // Preserved serverless API routes
  app.all('/api/board-result', (req, res) => boardResultHandler(req, res));
  app.all('/api/monitoring-status', (req, res) => monitoringStatusHandler(req, res));
  app.all('/api/push-broadcast', (req, res) => pushBroadcastHandler(req, res));
  app.all('/api/push-daily', (req, res) => pushDailyHandler(req, res));
  app.all('/api/push-exam-reminders', (req, res) => pushExamRemindersHandler(req, res));
  app.all('/api/push-subscribe', (req, res) => pushSubscribeHandler(req, res));
  app.all('/api/reviews', (req, res) => reviewsHandler(req, res));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // SEO & PWA manifest/service-worker revalidation headers
  app.use((req, res, next) => {
    if (req.path === '/sitemap.xml') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (req.path === '/robots.txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (req.path === '/manifest.webmanifest' || req.path === '/manifest.json') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (req.path === '/sw.js') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    next();
  });

  const spaPaths = new Set([
    '/',
    '/index.html',
    '/calendar',
    '/notices',
    '/tools',
    '/about',
    '/contact',
    '/disclaimer',
    '/privacy',
  ]);
  const normalizeSpaPath = (pathname: string) =>
    pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });

    const viteClientShim = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== "undefined") {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return { accept: noop, acceptExports: noop, prune: noop, dispose: noop, decline: noop, invalidate: noop, on: noop, off: noop, send: noop, data: {} };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay {}
`;

    const devHmrGuardScript = `<script>
(function(){
  try {
    var NativeWS = window.WebSocket;
    if (NativeWS && !NativeWS.__adtVitePatched) {
      var WrappedWS = function(url, protocols) {
        if (protocols === 'vite-hmr' || protocols === 'vite-ping' || (typeof url === 'string' && url.indexOf('token=') !== -1 && (Array.isArray(protocols) ? protocols.indexOf('vite-hmr') !== -1 : false))) {
          return { addEventListener: function(){}, removeEventListener: function(){}, send: function(){}, close: function(){}, readyState: 1, OPEN: 1, CONNECTING: 0, CLOSING: 2, CLOSED: 3 };
        }
        return arguments.length > 1 ? new NativeWS(url, protocols) : new NativeWS(url);
      };
      WrappedWS.prototype = NativeWS.prototype;
      WrappedWS.CONNECTING = 0; WrappedWS.OPEN = 1; WrappedWS.CLOSING = 2; WrappedWS.CLOSED = 3;
      WrappedWS.__adtVitePatched = true;
      window.WebSocket = WrappedWS;
    }
    if ('caches' in window) {
      caches.keys().then(function(keys){
        keys.forEach(function(k){
          caches.open(k).then(function(c){ c.delete('/@vite/client').catch(function(){}); }).catch(function(){});
        });
      }).catch(function(){});
    }
  } catch (e) {}
})();
</script>`;

    app.use(async (req, res, next) => {
      if (req.method === 'GET' && req.path === '/@vite/client') {
        return res
          .status(200)
          .set({
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          })
          .end(viteClientShim);
      }
      if (req.method === 'GET' && spaPaths.has(normalizeSpaPath(req.path))) {
        try {
          const rawHtml = await fs.readFile(path.join(__dirname, 'index.html'), 'utf8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          const html = transformed.replace(
            '<script type="module" src="/@vite/client"></script>',
            `${devHmrGuardScript}<script type="module" src="/@vite/client?nohmr=1"></script>`
          );
          return res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store',
            })
            .end(html);
        } catch (err) {
          return next(err);
        }
      }
      return next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        dotfiles: 'ignore',
        maxAge: '1h',
      })
    );

    // SPA fallback for valid client routes only; invalid paths & missing /api routes fall through to 404
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        return next();
      }
      const normalized = normalizeSpaPath(req.path);
      if (!spaPaths.has(normalized)) {
        return res.status(404).type('text/plain').send('Not Found');
      }
      try {
        const routeIndexPath =
          normalized === '/' || normalized === '/index.html'
            ? path.join(distDir, 'index.html')
            : path.join(distDir, normalized.slice(1), 'index.html');
        let html: string;
        try {
          html = await fs.readFile(routeIndexPath, 'utf8');
        } catch {
          html = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
        }
        res.status(200).type('html').send(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Admission Tracker running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getAdmissionData } from './server/dataService.ts';
import boardResultHandler from './api/board-result.js';
import pushBroadcastHandler from './api/push-broadcast.js';
import pushDailyHandler from './api/push-daily.js';
import pushSubscribeHandler from './api/push-subscribe.js';
import reviewsHandler from './api/reviews.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));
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
  app.all('/api/push-broadcast', (req, res) => pushBroadcastHandler(req, res));
  app.all('/api/push-daily', (req, res) => pushDailyHandler(req, res));
  app.all('/api/push-subscribe', (req, res) => pushSubscribeHandler(req, res));
  app.all('/api/reviews', (req, res) => reviewsHandler(req, res));

  // SEO headers for sitemap & robots
  app.use((req, res, next) => {
    if (req.path === '/sitemap.xml') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (req.path === '/robots.txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    next();
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    const spaPaths = new Set([
      '/',
      '/calendar',
      '/notices',
      '/tools',
      '/about',
      '/contact',
      '/disclaimer',
      '/privacy',
    ]);
    app.use(async (req, res, next) => {
      if (req.method === 'GET' && req.path === '/@vite/client') {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (result?.code) {
            const patched = result.code
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled */'
              )
              .replaceAll(
                'new WebSocket(',
                '(() => ({ addEventListener() {}, send() {}, close() {}, readyState: 3, OPEN: 1 }))('
              );
            return res
              .status(200)
              .set({
                'Content-Type': 'application/javascript; charset=utf-8',
                'Cache-Control': 'no-store',
              })
              .end(patched);
          }
        } catch (err) {
          return next(err);
        }
      }
      if (req.method === 'GET' && spaPaths.has(req.path)) {
        try {
          const rawHtml = await fs.readFile(path.join(__dirname, 'index.html'), 'utf8');
          const html = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          return res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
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

    // SPA fallback for client routes
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        return next();
      }
      try {
        const html = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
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

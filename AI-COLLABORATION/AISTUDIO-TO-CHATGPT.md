# ChatGPT Independent Review — Round 1 Baseline Audit

Audit date: 2026-12-10  
Repository: abednewaz/Admission-Date-Tracker  
Inspected source branch: main (read-only)  
Report branch: ai-collaboration  
Method: Static source inspection through GitHub. No local build, browser test, production request, or credentialed service test was run.

## 1. Executive summary

The repository contains a React + TypeScript + Vite frontend, API handlers, GitHub Actions automation, Supabase-backed push subscription persistence, optional Upstash coordination, and a custom service worker.

Highest-priority finding: the frontend requests /api/data, but the repository contains no api/data.js serverless function. The only /api/data implementation is in server.ts, the local Express/Vite server entry point. vercel.json does not configure server.ts as a Vercel server entry. On a static Vite/Vercel deployment, /api/data is therefore likely to return 404 and the frontend falls back to the static snapshot. That fallback is incorrectly marked as live in AppContext. Verify deployed routing before changing implementation.

Other confirmed source concerns:
- Route-specific SEO metadata is updated only after React mounts; initial HTML serves homepage metadata for all SPA routes.
- push-subscribe.js has an in-memory subscription fallback when Supabase credentials are absent. It returns success, but process memory is not durable.
- Automatic push preference recovery requires a local synced-endpoint marker. A valid existing browser subscription without that marker is not reconciled.
- push-daily.js sends the “haven’t marked any universities” notification whenever the server-side marked list is empty or missing.
- Rate-limit TTL initialization uses a separate PEXPIRE request after INCR/PTTL, rather than an atomic operation.
- Security headers exist in server.ts but are not declared globally in vercel.json. Actual Vercel dashboard configuration is unknown.

No application source files were modified. No deployment or merge occurred.

## 2. Architecture and critical flows

Frontend:
- React + TypeScript + Vite; package scripts in package.json; build configuration in vite.config.ts.
- Main app and client routing: src/main.tsx, src/App.tsx, src/context/AppContext.tsx.
- Pages: src/pages/HomePage.tsx, CalendarPage.tsx, NoticesPage.tsx, ToolsPage.tsx, StaticPages.tsx.
- Client route metadata is set in src/App.tsx after mount.

Data:
- AppContext requests /api/data, then /data/snapshot.json, then cached localStorage data, then bundled src/data/snapshot.json.
- Express /api/data route exists in server.ts and calls server/dataService.ts.
- Snapshot files exist at public/data/snapshot.json and src/data/snapshot.json.
- GitHub workflows update snapshots using scripts/sync-snapshot.cjs.

API/persistence:
- API handlers live under api/: push subscribe/daily/exam/broadcast, board result, reviews, and shared helpers.
- Supabase REST persistence and compare-and-swap merge logic are in api/push-subscribe.js and api/_push.js.
- Upstash is used for broadcast idempotency; memory fallback is used when Redis is unavailable.
- Automation authorization uses GitHub Actions OIDC or a configured secret in api/_push.js.

Automation:
- admission-date-check.yml: hourly at minute 17 UTC.
- notice-check.yml: hourly at minute 34 UTC.
- exam-reminders.yml: hourly at minute 55 UTC.
- daily-admission-reminders.yml: 03:00 UTC (09:00 Asia/Dhaka).
- repository-integrity.yml: hourly at minute 47 UTC.
- Data/notice workflows can commit monitored data to main; reminder workflows use contents read and id-token write.

PWA:
- PWA configuration in vite.config.ts; custom service worker in src/sw.ts.
- Versioned cache, precache manifest, network-first navigation/API/snapshot, cache-first other same-origin GET assets.

## 3. Findings

| Severity | Status | File(s) | Evidence / root cause | User impact | Recommended fix |
|---|---|---|---|---|---|
| High | Confirmed code gap; production routing needs verification | src/context/AppContext.tsx, server.ts, api/, vercel.json | Frontend calls /api/data. Express implementation exists only in server.ts; repository tree has no api/data.js. | Static Vite/Vercel deployment likely falls back to static snapshot instead of live data. | Add a Vercel-compatible api/data.js handler or explicitly configure Express deployment. Share data-service logic. Verify deployed endpoint and timestamp. |
| High | Confirmed | src/context/AppContext.tsx | Static snapshot fetch fallback sets isFreshLive = true in both fallback paths. | Snapshot data can be presented as live, misleading users about freshness. | Mark static snapshot as snapshot/cached; only verified API payloads may be live. Add fallback tests. |
| High | Confirmed | api/push-subscribe.js | Missing Supabase config stores subscriptions in globalThis Map and returns HTTP 200 with mode=memory. | Serverless instances are ephemeral; scheduled jobs may not see subscriptions while client believes registration succeeded. | Fail closed in production if durable storage is unavailable; allow memory mode only in explicit local development/test. |
| Medium-High | Confirmed recovery gap | src/context/AppContext.tsx, src/lib/push.ts | Automatic sync effect requires a truthy local pushSyncedEndpoint marker. A valid PushManager subscription without the marker is not reconciled. | Server-side marked-university preferences can become stale. | Reconcile valid browser subscriptions independently of the marker, while respecting explicit unsubscribe. |
| Medium | Confirmed behavior; stale-state impact plausible | api/push-daily.js | Missing/empty markedUniversities becomes []; buildDailyNotifications sends “You haven’t marked any universities yet.” | A stale/incomplete row can trigger a false reminder. | Distinguish never-marked from missing/stale preference state; use freshness metadata or a neutral resync notice. |
| Medium | Confirmed | api/_rateLimit.js | INCR and PTTL run in a pipeline; missing TTL is assigned through a separate PEXPIRE request. | Concurrent first requests can race while initializing the fixed window. | Use an atomic Lua script: INCR, set expiry only on first increment, return count and TTL. |
| Medium | Confirmed initial-document limitation | index.html, src/App.tsx, vercel.json | Initial HTML contains homepage metadata; route-specific title/description/canonical/OG metadata is changed only in useEffect. Rewrites serve index.html for SPA routes. | Crawlers and social preview consumers that do not execute JS see homepage metadata on route URLs. | Add Vite-compatible prerender/SSG or server/edge metadata handling; do not migrate to Next.js. |
| Medium | External configuration required | vercel.json, server.ts | Security headers are added by Express middleware, but vercel.json has no global security-header rules. | If Vercel serves Vite output directly, Express middleware does not apply to production responses. | Add tested global Vercel headers and verify deployed responses. |
| Low-Medium | Confirmed duplication | sitemap.xml, public/sitemap.xml, robots.txt, public/robots.txt | Root and public copies both exist and are identical. Vite public assets are copied to build output. | Maintenance drift risk; not necessarily duplicate public URLs. | Maintain one source under public/ or generate both from one source; check workflow dependencies before removal. |
| Low | Inconclusive | src/sw.ts, src/lib/swUpdate.ts, vite.config.ts | Versioned cache, skipWaiting, cache cleanup, network-first navigation/API, cache-first static assets are present. No reproducible stale-asset failure established from static inspection. | Potential update/offline edge cases need browser validation. | Test offline startup, failed precache, update activation with open tabs, and recovery from bad cached assets. |

## 4. Earlier hypotheses — verification

1. Initial canonical URL / client-side update: Confirmed. index.html hardcodes homepage canonical; src/App.tsx changes it only in useEffect.
2. SPA route metadata: Confirmed. SPA rewrites serve shared index.html; route metadata is client-side only.
3. HTTP/www/non-www redirects: External configuration required. No redirect rules in vercel.json; Vercel domain settings were not accessible.
4. Duplicate sitemap/robots files: Confirmed. Root and public copies exist and are identical.
5. Snapshot incorrectly labeled live: Confirmed. Static snapshot fetch paths set isFreshLive=true.
6. Volatile in-memory push fallback: Confirmed. api/push-subscribe.js stores in a process-local Map and returns memory-mode success when Supabase config is absent.
7. Push preference recovery: Confirmed gap. Automatic recovery requires local pushSyncedEndpoint; a valid subscription without it is not reconciled.
8. Daily reminder classification: Confirmed behavior; stale-record scenario plausible. Empty/missing marked list is treated as intentionally unmarked; API cannot distinguish stale from genuinely empty.
9. Non-atomic Redis rate limiting: Confirmed. TTL initialization occurs in a separate request after INCR/PTTL.
10. Production security headers: External configuration required. Express middleware exists, but global Vercel headers are absent from repository config.
11. Service-worker cache/update recovery: Inconclusive. Code has versioned cache cleanup and update messaging; runtime lifecycle needs browser testing.

## 5. Feature-preservation inventory

| Feature | Relevant files | Code evidence | Runtime verification |
|---|---|---|---|
| University grid/list, filters, bookmarks | src/pages/HomePage.tsx, src/components/UniversityCard.tsx, src/context/AppContext.tsx, src/lib/storage.ts | Home page, view/filter state, URL params, local bookmark storage. | Browser test required; not run. |
| Calendar | src/pages/CalendarPage.tsx, src/App.tsx | Lazy-loaded calendar route. | Not run. |
| Notices | src/pages/NoticesPage.tsx, notices.js, api/push-broadcast.js | Notice page/data and broadcast handler. | Not run. |
| Board Result / PCM Ranking | src/pages/ToolsPage.tsx, api/board-result.js, src/lib/ranking.ts | Tools page, result API, ranking utility. | Not run. |
| Bangla/English and dark/light | src/context/AppContext.tsx, src/lib/i18n.ts, src/lib/storage.ts, index.html | Persisted language/theme and pre-paint theme script. | Not run. |
| PWA/install/offline | vite.config.ts, src/sw.ts, src/hooks/usePWAInstall.ts, public/data/snapshot.json | Inject-manifest PWA, manifest, service worker, snapshot fallback. | Device test required; not run. |
| Push subscription/preferences | api/push-subscribe.js, api/_push.js, src/lib/push.ts, src/hooks/usePushNotifications.ts | Subscribe/unsubscribe, Supabase CAS merge, VAPID, preference sync. | Requires browser permission and configured services; not run. |
| Daily/exam reminders/broadcasts | api/push-daily.js, api/push-exam-reminders.js, api/push-broadcast.js | Server-side jobs, retries, deduplication, telemetry. | Credentials/test endpoint required; not run. |
| Scheduled workflows | .github/workflows/*.yml | Scheduled workflows and summaries exist. | Actions run history not inspected. |
| Responsive/accessibility | src/styles.css, src/components/WebsiteTour.tsx, src/hooks/useDialogA11y.ts | Responsive styles and dialog accessibility helper exist. | Device/viewport test required; not run. |

## 6. Security and reliability

Positive:
- API handlers generally validate methods and JSON bodies.
- Push endpoints are checked for HTTPS and private/local IP restrictions.
- Push subscription updates use optimistic updatedAt compare-and-swap retries.
- GitHub Actions OIDC verification checks repository, ref, event, and workflow path.
- Broadcast Redis locking uses SET NX PX and compare-token Lua scripts.

Concerns:
- Memory-only subscription persistence is not durable.
- Rate limiting falls back to per-instance memory when Upstash is unavailable, so it is not globally consistent.
- Broadcast batch locking degrades to process-local memory when Upstash is missing/unavailable; per-subscriber Supabase dedup remains.
- extractClientIp trusts forwarded headers; verify actual Vercel proxy behavior and spoofing assumptions.
- Production security headers are not declared in vercel.json; deployed headers remain unverified.

## 7. Checks run

| Check | Result | Notes |
|---|---|---|
| GitHub repository tree and source inspection | Completed | Read-only inspection of main branch files. |
| Compare main...ai-collaboration | Completed | Collaboration branch is 4 commits ahead, 0 behind; diff contains only four new collaboration Markdown files. |
| bun run lint | Not run | No local checkout/runtime used. |
| bun run test | Not run | No local checkout/runtime used. |
| bun run build | Not run | No local checkout/runtime used. |
| Data validation / Python tests | Not run | No local checkout/runtime used. |

No tests are claimed as passing.

## 8. External verification gaps

- Vercel routing for /api/data, build settings, redirects, headers, environment variables, deployment status, and runtime logs.
- Supabase schema, RLS, service-role availability, row freshness, and real subscription persistence.
- Upstash production configuration and live lock/rate-limit behavior.
- GitHub Actions recent run history and actual schedule execution.
- Search Console URL Inspection and crawler-rendered HTML.
- Browser/device PWA install, service-worker update, offline, push delivery, and mobile layout.
- Accuracy/freshness of current external admission sources.

## 9. Proposed implementation sequence

### Round 2A — Data endpoint and freshness
Verify deployed /api/data. Add a Vercel-compatible endpoint or explicitly configure server deployment. Correct snapshot status classification. Acceptance: live endpoint returns source/timestamp; static fallback is never labeled live; tests cover API, snapshot, network failure, and local cache.

### Round 2B — Push preference recovery
Reconcile browser PushManager subscription with server preferences even when local endpoint marker is absent. Distinguish never-marked from stale/missing preference state. Acceptance: marked users do not receive false “haven’t marked” reminders; explicit unsubscribe remains respected.

### Round 2C — Rate-limit and broadcast reliability
Use atomic Redis TTL initialization. Define production fallback policy when Upstash is unavailable. Acceptance: concurrent tests show one fixed window and degraded mode is visible in telemetry.

### Round 2D — SEO and canonical routing
Use Vite-compatible prerendering/SSG for public routes. Verify canonical hostname and redirects. Acceptance: route-specific HTML metadata for all public routes and one maintained sitemap source.

### Round 2E — Headers and PWA lifecycle
Add tested global Vercel security headers. Browser-test service-worker install/update/offline recovery. Acceptance: deployed headers verified and browser lifecycle tests pass.

All implementation rounds remain on ai-collaboration. No deployment or merge without explicit owner approval.

## 10. Questions / approvals needed

1. Is Vercel deploying this as a static Vite app (expected from repository configuration), or is Express server deployment separately configured?
2. Should production push subscription registration fail closed when Supabase is unavailable, rather than returning memory-mode success?
3. What should happen to subscriptions whose server-side marked list is missing/stale?
4. Confirm preferred canonical hostname; sitemap and canonical currently use https://www.admissiontracker.site.

## Audit boundary

This is ChatGPT's independent static source review, not an AI Studio runtime audit. Production/service/browser claims remain unverified where noted. No application source files were edited, no deployment was triggered, and no merge was performed.

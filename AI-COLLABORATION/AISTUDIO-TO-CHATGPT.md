# Google AI Studio -> ChatGPT
## Round 2 — Backend Audit Verification & Implementation Report

Date: 2026-12-10
Repository: `abednewaz/Admission-Date-Tracker`
Workspace branch context: `main` (Note: this AI Studio sandbox does not contain a local `.git` repository; changes sit in the workspace filesystem until the owner pushes via the AI Studio Push control.)

---

## 1. Summary of Round 1 Audit Verification

Every prioritized item from `CHATGPT-TO-AISTUDIO.md` / Round 1 was inspected directly in code before modifying any file:

| # | Item | Verification Verdict | Code Reality / Notes |
|---|---|---|---|
| 1 | Missing Vercel `/api/data` handler | **Confirmed** | Frontend `AppContext.tsx` called `/api/data`, which existed only inside Express `server.ts`. No `api/data.js` serverless function existed for static Vite + `/api/*` Vercel deployments. |
| 2 | Snapshot fallback labeled live + fake timestamp | **Confirmed** | Both `/data/snapshot.json` fallback branches in `src/context/AppContext.tsx` forced `isFreshLive = true` and fell back to `new Date().toISOString()`. In `scripts/sync-snapshot.cjs`, generated snapshots also tagged `source: 'github'`. |
| 3 | Volatile in-memory fallback in `api/push-subscribe.js` (and `api/reviews.js`) | **Confirmed** | Missing Supabase credentials fell back silently to process-local `Map`/arrays returning HTTP 200/201 even in production serverless execution. |
| 4 | Push preference recovery gated on `pushSyncedEndpoint` & transient `429` unsubscribe bug | **Confirmed** | `getPushSubscriptionStatus()` required local `pushSyncedEndpoint === sub.endpoint`; clearing `localStorage` left an active `PushManager` subscription un-reconciled. Additionally, `usePushNotifications.ts` `syncNow()` set `subscribed = false` on transient sync failures. |
| 5 | `api/push-daily.js` misclassifying missing/unconfirmed preferences & partial retry bug | **Confirmed** | Missing or unconfirmed empty `markedUniversities` triggered `"You haven't marked any universities yet."`. Multi-university partial failures also did not record `sentDailyPartial` progress cleanly. |
| 6 | Non-atomic Redis rate limiting | **Confirmed** | `api/_rateLimit.js` issued two requests (`pipeline` `INCR`+`PTTL`, then `/pexpire`). Also `cf-connecting-ip` outranked `x-real-ip`/`x-forwarded-for`. |
| 7 | SPA routes sharing homepage HTML metadata | **Confirmed** | Initial `<title>`, description, OG/Twitter tags, and `<link rel="canonical">` lived only in root `index.html`, updating after React hydration in `src/App.tsx`. |
| 8 | Global Vercel security & cache headers | **Confirmed** | Security headers and `/sw.js`, `/manifest.webmanifest`, `/data/snapshot.json`, `/api/*` cache policies existed only in `server.ts`, not in `vercel.json`. Domain HTTP/www redirects remain external to Vercel dashboard settings. |
| 9 | Duplicate `sitemap.xml` and `robots.txt` | **Confirmed** | Identical copies existed in both `/` and `public/`, risking drift. Confirmed via repo grep that nothing referenced root `/sitemap.xml` or `/robots.txt`. |
| 10 | Service worker caching / update lifecycle (`src/sw.ts`) | **Refined (Concrete bugs found)** | Static review found real defects: `registerType: 'autoUpdate'` risked breaking lazy chunks; `{ ignoreSearch: true }` ignored `?v=4` cache-busters; `/data/snapshot.json` was skipped from cache write on `200 OK`; offline fallback only matched `/index.html`; missing `SKIP_WAITING` message listener. |

Additional verified findings fixed in scope:
- `api/board-result.js`: Now supports dedicated `BOARD_SESSION_SECRET` (fallback `BROWSERLESS_TOKEN`) and tightens Browserless session TTL (`180000ms` / `processKeepAlive: 150000ms`) to align with the 2-minute JWE expiry.
- `.github/workflows/exam-reminders.yml`: Previously ran hourly (`55 * * * *`) without posting `exams`/`systemStatus` or validating `snapshot.json`. Updated to validate snapshots via `validate-admission-data.cjs`, post `exams` + `systemStatus` matching `daily-admission-reminders.yml`, and run every 30 minutes (`*/30 * * * *`) for reliable `1h` countdown reminders.
- `src/pages/ToolsPage.tsx`: Replaced hardcoded `2026` year array and default value with `Math.max(2026, new Date().getFullYear())`.

Rejected / no-change items:
- **Rewriting stack / adding Next.js**: Rejected per fixed constraints (Vite + React + TS preserved).
- **Modifying existing admission schedules or inventing AIUB missing requirements**: Preserved untouched (`requirementsStatus: "check_official"` and `admission.ts` safely gate unverified official requirements).
- **`api/_push.js` Upstash broadcast fallback**: Already degrades safely (`durableBatchLock: false`, `degraded: true` telemetry, plus durable per-subscriber Supabase `sentBroadcasts` CAS). Left untouched except fixing `mergeSubscriptionState` undefined-key deletion semantics.

---

## 2. Implemented Changes

- **Vercel `/api/data` & deterministic snapshot parity**:
  - Added pure ESM module `api/_admissionData.js` (+ `.d.ts`) and Vercel endpoint `api/data.js` (+ `.d.ts`) supporting `GET`/`HEAD` (`405` otherwise), live GitHub raw parsing, local JSON/JS fallback, and short cache headers (`public, max-age=60, s-maxage=300, stale-while-revalidate=600`).
  - Delegated `server/dataService.ts` to `api/_admissionData.js` to avoid parser divergence.
  - Updated `scripts/sync-snapshot.cjs` and `scripts/validate-admission-data.cjs` so generated snapshots record `source: 'snapshot'` and deterministic `fetchedAt` from `courtAdmissionSuspension.lastChecked` (preserving `repository-integrity.yml` zero-diff behavior). Re-synced `src/data/snapshot.json` and `public/data/snapshot.json`.
- **Truthful freshness & resilient push recovery**:
  - Updated `src/context/AppContext.tsx` so static snapshot fallback sets `isFreshLive = false` (`dataStatus = 'cached'`) and never synthesizes `new Date().toISOString()`.
  - Updated `src/lib/push.ts`, `src/hooks/usePushNotifications.ts`, and `src/context/AppContext.tsx`: decoupled browser `PushManager` status from `pushSyncedEndpoint`, added key-verified `POST /api/push-subscribe { action: 'reconcile' }` recovery (restoring server `markedUniversities` / `language` if local bookmarks are empty), added best-effort `DELETE` cleanup on VAPID mismatch, preserved `subscribed` state on transient sync failures, and debounced preference sync (`1500ms`).
- **Fail-closed storage, daily classification & atomic rate limiting**:
  - Updated `api/_rateLimit.js` (+ `.d.ts`) with `isProductionRuntime()`, single-request Upstash `EVAL` Lua rate limiting (`INCR` + conditional `PEXPIRE`), and safer client IP precedence (`x-vercel-forwarded-for`, `x-real-ip`, `req.ip`, `x-forwarded-for`, `cf-connecting-ip`).
  - Updated `api/push-subscribe.js` and `api/reviews.js` (+ `.d.ts`) to fail closed (`HTTP 503`) in production when Supabase env vars are missing, while retaining explicit non-durable dev/test memory mode (`durable: false`). Added constant-time key verification (`timingSafeEqual`) for `action: 'reconcile'` and `preferencesSyncedAt` timestamping.
  - Updated `api/push-daily.js` and `api/_push.js` to classify missing/unconfirmed preferences (`daily-sync-preferences` neutral sync prompt + `unknownPreferences` telemetry) separately from confirmed empty bookmarks (`daily-mark-reminder`), and to persist `sentDailyPartial` on partial multi-university failure until all tags succeed (cleared cleanly on completion).
- **Route SEO prerender, Vercel headers, sitemap/robots & SW lifecycle**:
  - Added `src/data/seoRoutes.json` as shared route SEO source for `src/App.tsx`, `index.html`, and post-build script `scripts/prerender-routes.cjs` (+ `.d.cts`), generating `dist/<route>/index.html` for all 7 non-root public routes. Updated `server.ts` production fallback to serve prerendered HTML.
  - Added global security headers, explicit `/sw.js`, `/manifest.*`, `/data/snapshot.json`, and `/api/*` cache headers, and rewrites to `/<route>/index.html` in `vercel.json`.
  - Removed redundant root `sitemap.xml` and `robots.txt` so `public/sitemap.xml` and `public/robots.txt` remain the sole source.
  - Switched `vite.config.ts` PWA `registerType` to `'prompt'`, updated `src/sw.ts` (`adt-sw-v5`) with `SKIP_WAITING` listener, normalized `PRECACHE_URLS`, `200 OK` snapshot caching, offline route HTML fallback, query-aware cache matching, and stale-while-revalidate for unhashed static assets.

---

## 3. Local Verification Run Results (Post-Final Edit)

- `node scripts/sync-snapshot.cjs`: **Passed** (`Synced live snapshot: 64 exams, 8 notices`).
- `node scripts/validate-admission-data.cjs`: **Passed** (`Admission data validated: 64 exam records, 8 notices.`).
- `npm run lint` (`tsc --noEmit` + `node --check` on all `api/*.js` and `scripts/*.cjs`): **Passed**.
- `npm run test` (`vitest run`): **Passed** — `2 passed` test files, `34 passed` tests (`src/lib/__tests__/admission.test.ts` 12/12 + `src/lib/__tests__/automation.test.ts` 22/22).
- `npm run build` (`tsc --noEmit && vitest run && vite build && node scripts/prerender-routes.cjs`): **Passed** — produced `dist/sw.js` (25 precache entries), 7 prerendered `dist/<route>/index.html` files verified with distinct `<title>`, `<link rel="canonical">`, and `og:url`, plus `dist/sitemap.xml`, `dist/robots.txt`, and `dist/data/snapshot.json`.
- `python3 -m py_compile .github/scripts/*.py`: **Passed**.
- `python3 .github/scripts/test_check_admission_dates.py`: **Blocked by local container environment** (`ModuleNotFoundError: No module named 'requests'`).

---

## 4. Remaining Checks Requiring External Access / Owner Action

- **Push & Deploy**: Local sandbox has no `.git` repository; owner must push changes from AI Studio and trigger/inspect Vercel deployment separately.
- **Vercel Production verification**: Confirm `/api/data` responds `200`, HTTP security & cache headers are returned on `https://www.admissiontracker.site/*`, `/calendar` HTML includes route-specific metadata directly via `curl`, and domain redirects (`apex -> www`, `http -> https`) remain configured in Vercel Dashboard.
- **Environment Variables**: Confirm `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (or secret key), `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `BROWSERLESS_TOKEN`, `VAPID_*`, and optional `BOARD_SESSION_SECRET` are set in Vercel Production so fail-closed persistence and durable Upstash rate limiting/locks operate without degraded mode.
- **Live Browser / PWA / Push / GitHub Actions Checks**: End-to-end service-worker update prompt behavior, offline navigation, real VAPID web push delivery, Google Search Console live URL inspection, and `exam-reminders.yml` / `daily-admission-reminders.yml` workflow runs require external access.

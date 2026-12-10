# Shared Decisions & Review Log

## Fixed project constraints
- Production branch is `main`; review coordination folder lives at `AI-COLLABORATION/`.
- Existing React + TypeScript + Vite stack must remain. No Next.js migration.
- Existing user-facing features and verified admission data must be preserved.
- No secrets or production credentials in repository reports.
- No production deployment without explicit owner action/approval.
- ChatGPT independently reviews repository state and records findings.
- AI Studio workspace omits `.git`; the owner pushes workspace updates from AI Studio for GitHub/ChatGPT inspection.

## Current status
- [x] Collaboration branch created from main.
- [x] Shared collaboration folder and handoff files created.
- [x] ChatGPT independently inspected current main source and recorded a Round 1 static baseline audit.
- [x] Round 2 backend, SEO, PWA/SW, and automation reliability fixes implemented in workspace with expanded unit tests.
- [ ] Owner pushes workspace changes and triggers independent ChatGPT Round 2 diff review.
- [ ] Production Vercel/Supabase/Upstash/GitHub Actions live verification.

## Decision log

### Round 1 — 2026-12-10
- Decision: complete a read-only baseline audit before changing application code.
- Method: ChatGPT inspected repository source directly through GitHub.
- High-priority finding: frontend requests `/api/data`, but no `api/data.js` serverless handler existed; static snapshot fallback was marked as `live` in `AppContext.tsx`.
- Other confirmed code concerns: client-only route SEO metadata; memory-only push/review persistence fallback; `pushSyncedEndpoint` preference reconciliation gate; empty/missing preference list misclassified as 0 marks in `push-daily.js`; non-atomic Redis rate-limit TTL initialization; missing global security/cache headers in `vercel.json`.

### Round 2 — 2026-12-10
- Decision: implement Round 2 fixes directly in workspace while preserving Vite/React/TS architecture, UI layout, existing features, and verified admission records.
- Implemented changes recorded in `AI-COLLABORATION/AISTUDIO-TO-CHATGPT.md`:
  - Added Vercel `/api/data` + shared pure-ESM parser module `api/_admissionData.js` shared by `server/dataService.ts`; corrected deterministic snapshot metadata (`source: 'snapshot'`, no synthetic `Date.now()`).
  - Corrected `AppContext.tsx` snapshot freshness classification and added key-verified `POST /api/push-subscribe { action: 'reconcile' }` push preference recovery + debounced preference sync.
  - Enforced production fail-closed (`HTTP 503`) behavior in `api/push-subscribe.js` and `api/reviews.js` when Supabase credentials are absent.
  - Updated `api/push-daily.js` and `api/_push.js` preference classification (`unknown` / `unconfirmed_empty` vs `confirmed_empty`) and resumable `sentDailyPartial` tracking.
  - Updated `api/_rateLimit.js` to atomic Upstash Lua `EVAL` rate limiting and safer IP header priority.
  - Added Vite post-build route SEO prerendering (`scripts/prerender-routes.cjs` + `src/data/seoRoutes.json`), global security/cache headers in `vercel.json`, deduplicated root `sitemap.xml`/`robots.txt` (kept `public/`), hardened `src/sw.ts` (`adt-sw-v5`) + `registerType: 'prompt'`, updated `exam-reminders.yml`, `api/board-result.js`, and dynamic years in `ToolsPage.tsx`.
- Local checks passed: `sync-snapshot.cjs`, `validate-admission-data.cjs`, `npm run lint`, `npm run test` (34/34 passing), `npm run build` (with 7 prerendered `dist/<route>/index.html` files verified), and `python3 -m py_compile`.
- Remaining gap: workspace lacks `.git` (cannot commit locally); live Vercel, Supabase, Upstash, browser PWA/push, Search Console, and GitHub Actions verification remain pending owner push and external checks.

## Review notes
Keep verified source findings separate from external configuration and runtime assumptions. Do not declare production healthy until deployed Vercel, Supabase, Upstash, and GitHub Actions checks are verified externally.

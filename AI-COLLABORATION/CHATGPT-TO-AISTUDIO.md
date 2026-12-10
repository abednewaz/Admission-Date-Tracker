# ChatGPT → Google AI Studio
## Round 1 — Baseline repository audit (READ-ONLY)

**Current phase: audit only. Do not edit application code yet.**

You are collaborating on the production Admission Tracker repository:
`abednewaz/Admission-Date-Tracker`

The repository owner uses ChatGPT as an independent reviewer. This Markdown folder is the shared handoff channel. The owner will press Push in your interface so ChatGPT can inspect your report and later code changes.

### Non-negotiable constraints
1. Do not modify, delete, rename, or reformat application files in this round.
2. Do not install, remove, or upgrade dependencies.
3. Do not change deployment configuration, GitHub Actions, secrets, environment variables, Supabase, Upstash, Vercel, or production data.
4. Do not migrate away from the existing React + TypeScript + Vite architecture. No Next.js migration.
5. Do not remove or weaken any existing feature to simplify the audit.
6. Do not claim that production behavior is verified based only on local code inspection.
7. Do not reveal secrets. If a secret is accidentally visible, do not copy it into this report.

### Product functionality that must be preserved
The existing app includes university discovery in grid/list views, filters and bookmarks, admission calendar, notices, student tools (Board Result and PCM Ranking), Bangla/English language switching, dark/light theme, user manual, PWA/install/offline behavior, push subscription and notifications, exam and daily reminders, scheduled data/notice workflows, official university links, and responsive mobile layouts. Treat this list as preservation requirements, not proof that every feature currently works.

### Audit tasks
Inspect the repository systematically, including:
- package scripts, dependencies, build configuration, routing, page metadata, canonical URLs, sitemap, robots.txt, structured data, and static/SPA route delivery;
- API routes, validation, authentication/authorization, CORS, security headers, rate limiting, error handling, logging, and caching;
- Supabase persistence and fallback behavior, Upstash Redis usage and concurrency/locking;
- push subscription lifecycle, preference persistence/recovery, daily reminders, exam reminders, broadcast delivery, retries, and duplicate-send prevention;
- service worker, PWA manifest, cache versioning, update lifecycle, offline behavior;
- GitHub Actions schedules, time zones, permissions, concurrency, retries, and failure visibility;
- admission data sources, data validation, snapshot freshness indicators, and safeguards against fabricated/unverified data;
- accessibility, responsive behavior, performance, and visual implementation.

### Specific hypotheses to verify (do not assume they are bugs)
Earlier review raised these possible concerns. Re-open the current code and determine whether each is still present, fixed, or not applicable:
1. The initial canonical URL may be hard-coded in `index.html` while route canonical updates happen only after React mounts.
2. SPA routes may serve identical HTML metadata, potentially limiting route-specific indexing.
3. HTTP/www/non-www redirects may depend on Vercel domain settings rather than explicit repository configuration.
4. Duplicate sitemap/robots files may exist in root and `public/`.
5. Snapshot data may be labeled as live data even when it is loaded from a cached/offline snapshot.
6. Push subscription code may have a volatile in-memory fallback that can report success without durable persistence.
7. Push preference recovery/reconciliation may fail for browser users or stale subscriptions.
8. Daily reminder logic may incorrectly classify users with missing/stale preference records as having no marked universities.
9. Redis rate limiting may use multiple non-atomic commands where an atomic operation is needed.
10. Security headers may be configured in a server file but not applied by the production Vercel deployment.
11. Service-worker cache/update recovery may leave users on stale assets or stale data.

For every hypothesis, provide file paths, relevant functions/logic, and evidence. Clearly label it confirmed, not reproduced, already fixed, or inconclusive.

### Required output
Write your full report in `AI-COLLABORATION/AISTUDIO-TO-CHATGPT.md`, replacing its starter template. Include:

1. Executive summary with severity-ranked findings.
2. Architecture and critical data/request flows.
3. A table of findings: severity, status, exact file(s), evidence/root cause, user impact, recommended fix.
4. A separate status for all 11 hypotheses above.
5. Feature-preservation inventory: feature, relevant files, static/code evidence, runtime testability.
6. Security/reliability risks and any external configuration needed.
7. Exact build/lint/test commands available in package scripts and whether you ran them. In this read-only round, running existing non-mutating checks is allowed; do not run commands that modify files or contact production systems.
8. Gaps that cannot be verified without production access or credentials.
9. A prioritized implementation plan divided into small, reviewable rounds. Identify high-risk changes that need explicit owner approval.

### End-of-round instruction
Do not implement fixes or redesign in this round. End with a short list of the exact approvals or information you need from the owner. Wait for ChatGPT's independent review before editing application code.

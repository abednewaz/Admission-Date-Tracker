# Admission Tracker

**Admission Tracker** is a bilingual (English / বাংলা), offline-capable Progressive Web App and web platform for tracking **Bangladesh undergraduate admission dates, exam schedules, application deadlines, eligibility requirements, official notices, and student tools** for the 2026–27 admission cycle.

Live site: https://www.admissiontracker.site/

---

## Core Features

- **University Admission Directory (`/`)**: Search by university name, short code (`DU`, `BUET`, `GST`, `RU`), unit, or exam date. Filter by **Upcoming / All / Finished**, **Public / Private**, and study track, and switch between responsive **Grid** and **List** views.
- **Marked-Only Live Exam Timer & Calendar (`/calendar`)**: Bookmark target universities to activate a live personal countdown timer on the hero card, track highlighted dates on a monthly calendar, and receive timed exam reminders.
- **Admission Notice Board (`/notices`)**: Search official university circulars, filter important announcements, and read full notice summaries with verified official links.
- **Student Tools (`/tools`)**:
  - **Education Board Result Check** (`/api/board-result` via Browserless + `educationboardresults.gov.bd`)
  - **HSC PCM National Ranking Estimator** (10-board distribution benchmark)
  - **Group Eligibility Checker & DGME Medical Colleges Directory** (public & private colleges)
- **Web Push Notifications & Unsubscribe**: Opt-in reminders (7 days, 2 days, 24 hours, and 1 hour before marked exams) and important notice broadcasts stored via `/api/push-subscribe` in Supabase PostgreSQL, with full management and one-click **Unsubscribe** support.
- **Bilingual & Themeable UI**: English & বাংলা switching, Dark / Light appearance mode, and Ocean / Sunset / Emerald colour palettes.

---

## Architecture & Project Structure

```text
.
├── data.js                          # Primary university admission schedule & requirement records
├── notices.js                       # Official admission notice feed
├── medical-data.js                  # Public & private medical college directory (DGME)
├── system-status.js                 # Court suspension status & automated check metadata
├── server.ts                        # Express server + Vite dev middleware + API router (port 3000)
├── server/                          # Server-side parsers & live GitHub snapshot fetcher
├── api/                             # Vercel serverless API endpoints (+ Express adapters)
│   ├── _rateLimit.js                # Layered Upstash Redis / in-memory hashed-IP rate limiter & SSRF guard
│   ├── board-result.js              # Official SSC/HSC board marksheet lookup proxy
│   ├── push-subscribe.js            # Push subscription register (POST) & unsubscribe (DELETE)
│   ├── push-daily.js                # Daily reminder batch dispatcher (OIDC / bearer protected)
│   ├── push-exam-reminders.js       # Scheduled marked-university exam countdown reminder dispatcher
│   ├── push-broadcast.js            # Curated notice push broadcaster
│   └── reviews.js                   # Student reviews GET/POST endpoint backed by Supabase
├── scripts/
│   ├── sync-snapshot.cjs            # Builds deterministic src/data/snapshot.json & public/data/snapshot.json
│   └── validate-admission-data.cjs  # Strict schema, date, duplicate, and scraped-noise validator
├── .github/
│   ├── workflows/                   # Automated monitoring, reminder, icon & integrity workflows
│   └── scripts/                     # Python admission/notice scrapers & unit tests
└── src/                             # React 19 + TypeScript + Tailwind CSS v4 SPA & service worker (src/sw.ts)
```

---

## Data Pipeline & Validation

`data.js`, `notices.js`, `medical-data.js`, and `system-status.js` are the single source of truth for admission records.

After editing any root `.js` data file:

```bash
node scripts/sync-snapshot.cjs
node scripts/validate-admission-data.cjs
```

- `sync-snapshot.cjs` regenerates `src/data/snapshot.json` and `public/data/snapshot.json` deterministically.
- `validate-admission-data.cjs` fails on malformed dates, illogical chronological ranges (`open <= deadline <= exam`), duplicate `(universityName, unit)` entries, scraped HTML/navigation noise, missing `systemStatus` audit timestamps, or out-of-sync snapshots.

---

## GitHub Actions Workflows

1. **Admission Date Checker** (`.github/workflows/admission-date-check.yml`) — Hourly (`cron: "17 * * * *"`) check of official portals via `check_admission_dates.py`, validates updated data with `validate-admission-data.cjs`, commits verified changes, and broadcasts urgent changes.
2. **Admission Notice Checker** (`.github/workflows/notice-check.yml`) — Hourly (`cron: "34 * * * *"`) public & private university notice scan via `monitor_public_notices.py`, validated before commit/broadcast.
3. **Daily Admission Reminders** (`.github/workflows/daily-admission-reminders.yml`) — Runs daily at `09:00 Asia/Dhaka` (`03:00 UTC`) calling `/api/push-daily` with Vercel OIDC auth.
4. **Exam Countdown Reminders** (`.github/workflows/exam-reminders.yml`) — Runs every 30 minutes calling `/api/push-exam-reminders` for marked university exams.
5. **Repository Integrity Check** (`.github/workflows/repository-integrity.yml`) — Validates data integrity, snapshot sync, `bun run lint`, `bun test`, `bun run build`, and Python `check_admission_dates.py` unit tests on every push, PR, and daily schedule.
6. **Generate PWA Icons** (`.github/workflows/generate-pwa-icons.yml`) — Renders `public/icon-192.png`, `public/icon-512.png`, and `public/apple-touch-icon.png` from `public/icon.svg`.

---

## Local Development

Install dependencies (pinned with `bun.lock`):

```bash
bun install
```

Run the development server (`http://localhost:3000`):

```bash
npm run dev
```

Verify types, API JS syntax, unit tests, and production bundle:

```bash
npm run lint
npm test
npm run build
```

Validate Python scrapers and unit tests:

```bash
python3 -m py_compile .github/scripts/*.py
python3 .github/scripts/test_check_admission_dates.py
```

---

## Environment Variables

Copy `.env.example` and configure environment variables on Vercel / server (never commit secrets):

- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
- `BROWSERLESS_TOKEN`
- `BROADCAST_SECRET`, `BOARD_SESSION_SECRET`, `VERCEL_AUTOMATION_BYPASS_SECRET`
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (optional distributed serverless rate limiter store)

---

## Maintainer

**Abed Newaz** — `the.abednewaz@gmail.com`

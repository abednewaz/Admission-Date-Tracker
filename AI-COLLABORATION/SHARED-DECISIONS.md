# Shared Decisions & Review Log

## Fixed project constraints
- Production branch is main; main branch is ai-collaboration.
- Existing React + TypeScript + Vite stack must remain. No Next.js migration.
- Existing user-facing features and verified admission data must be preserved.
- No secrets or production credentials in repository reports.
- No production deployment or merge without explicit owner approval.
- ChatGPT independently reviews repository state and records findings on the main branch.
- The repository owner does not need to relay messages between AI tools; ChatGPT will use GitHub directly where available.

## Current status
- [x] Collaboration branch created from main.
- [x] Shared collaboration folder and handoff files created.
- [x] ChatGPT independently inspected current main source and verified main branch diff.
- [x] ChatGPT recorded a static Round 1 baseline audit.
- [ ] Production Vercel/Supabase/Upstash/GitHub Actions checks.
- [ ] Agree on implementation scope and acceptance criteria.
- [ ] Implement fixes in small rounds on ai-collaboration.
- [ ] Run verification and review final diff.
- [ ] Owner approves merge to main.

## Decision log

### Round 1 — 2026-12-10
- Decision: complete a read-only baseline audit before changing application code.
- Method: ChatGPT inspected repository source directly through GitHub because AI Studio's connected workspace only exposes main and does not contain the collaboration folder.
- Result: static source review recorded in AISTUDIO-TO-CHATGPT.md. This is a ChatGPT-authored independent review, not an AI Studio report.
- High-priority finding: frontend requests /api/data, but no api/data.js serverless handler exists; the only route implementation is in local Express server.ts. Static snapshot fallback is marked as live in AppContext. Production routing needs Vercel verification.
- Other confirmed code concerns: SPA metadata only updates client-side; memory-only push persistence fallback; preference reconciliation gate; empty preference list daily notification; non-atomic Redis rate-limit TTL initialization; no global security headers in repository Vercel config.
- No application source files modified. No deployment or merge occurred.

## Review notes
Keep verified source findings separate from external configuration and runtime assumptions. Do not declare production healthy or say ALL IS OK until production checks and acceptance criteria are verified.

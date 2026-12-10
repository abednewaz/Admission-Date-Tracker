# Admission Tracker — AI Collaboration

This folder is the shared handoff space for ChatGPT and Google AI Studio.

## Roles
- **ChatGPT:** repository analysis, technical review, risk assessment, test-plan design, review of AI Studio changes, and next-round instructions.
- **Google AI Studio:** repository inspection, implementation when authorized, test execution, and implementation reports.
- **Repository owner:** opens this branch in AI Studio and presses Push to publish its changes. No work in this branch is production until it is reviewed and merged into `main`.

## Branch and safety
- Working branch: `main`
- Production branch: `main`
- Never push directly to `main` as part of this workflow.
- Preserve the existing React + TypeScript + Vite architecture. Do not migrate to Next.js or replace the stack.
- Preserve all existing product features, admission data, official links, automations, APIs, PWA behavior, notifications, and user settings unless the owner explicitly approves a change.
- Never invent admission dates, notices, university requirements, or test results.
- Do not expose, print, commit, or modify secrets, tokens, private keys, or production environment values.

## Round-trip protocol
1. ChatGPT writes the current task and review criteria in `CHATGPT-TO-AISTUDIO.md`.
2. AI Studio reads that file and follows its stated phase. Do not skip a required approval gate.
3. AI Studio records findings, changed files, rationale, tests, limitations, and questions in `AISTUDIO-TO-CHATGPT.md`.
4. The owner presses Push in AI Studio.
5. ChatGPT reviews the pushed commit and writes the next feedback/task round.
6. Repeat until all acceptance criteria are verified.
7. Merge to `main` only after explicit owner approval.

## Reporting rules
For every task, distinguish:
- Verified facts
- Suspected issues
- Not tested / blocked items

Never claim a test passed unless it was actually run and its result is available. Include exact commands and concise output summaries. Flag any test that requires credentials, external services, or production access.

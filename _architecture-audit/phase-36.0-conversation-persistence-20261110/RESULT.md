# Phase 36.0 — Conversation persistence

Date: 2026-11-10
Branch: `work/ghalam-ai-completion-20261031`
Starting HEAD: `5aa2f9615a055b2f1af7974d7af9b4d30b64954a`

## Changes
- Added PostgreSQL conversation storage in `memory_documents`, scoped to tenant and user, with duplicate-ID protection and bounded reads (50 messages per user, 1,000 users, 200 search results).
- Converted brain/conversation memory flow and its callers to async; PostgreSQL is selected when `DATABASE_URL` is configured and shared in-memory storage is used for development otherwise.
- Added migration index for tenant/user/time conversation lookups and repository tests.
- Updated README persistence notes. Fixed `runtime-test.ts` to await the asynchronous response instead of printing a pending Promise.

## Validation
- `npm run build` — passed.
- `npm test` — passed, including tenant isolation, API auth integration, PostgreSQL repository fakes, and system tests.
- `npm exec -- tsx core/database/postgres-conversation-store-test.ts` — passed.
- `npm exec -- tsx runtime-test.ts` — passed; runtime produced `START_SALES`.
- `git diff --check` — reports four pre-existing/other-phase trailing blank-line warnings in `core/container/service-container.ts`, `core/product/brain/product-brain.ts`, `core/rag/context/sales-context.ts`, and `core/sales/offer/offer-engine.ts`; no whitespace errors in this phase's test file.

## Environment limitation
No live PostgreSQL instance or configured database URL was available, so migrations and persistence were tested with repository fakes and build checks, not against a running database. `.env.example` and README document local setup.

## Recovery
Pre-edit copies and starting Git state are retained in this directory. `runtime-test.ts.pre-fix` is the immediate pre-edit copy for the async test harness.

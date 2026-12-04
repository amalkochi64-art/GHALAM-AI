# Phase 36.1 — Unbounded conversation retrieval

Date: 2026-11-10
Branch: `work/ghalam-ai-completion-20261031`
Starting HEAD: `5aa2f9615a055b2f1af7974d7af9b4d30b64954a`

## Changes
- Removed the 50-message cap from per-user conversation history in PostgreSQL and in-memory stores.
- Removed automatic in-memory truncation after 1,000 messages per user.
- Removed the 200-result search and 1,000-result conversation listing limits from both stores.
- Documented unlimited conversation history retrieval in README.
- Added regression tests covering 1,105 in-memory messages and 125 PostgreSQL-fake history records, retaining tenant and user scoping.

## Validation
- `npm exec -- tsx core/brain/memory/memory-store-test.ts` — passed (1,105 messages returned by history, search, and list).
- `npm exec -- tsx core/database/postgres-conversation-store-test.ts` — passed (125 history records; SQL remains tenant/user scoped and has no LIMIT).
- Targeted strict TypeScript check for changed storage and test files — passed.
- Full `npm run build` remains blocked by three root-level untracked duplicate files (`memory-store.ts`, `postgres-conversation-store.ts`, `postgres-conversation-store-test.ts`) whose imports point to modules that do not exist at those root-relative paths. These were left untouched to preserve existing workspace files.

## Recovery
Pre-edit copies, branch, HEAD, and Git status are stored in this directory.

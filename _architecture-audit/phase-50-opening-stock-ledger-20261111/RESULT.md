# Phase 50 — Opening stock ledger entry

## Delivered

- Product creation now initializes persisted stock at zero and records any provided opening quantity as a `receive` ledger movement with actor, timestamp, reason, and unique key.
- The PostgreSQL product insert and opening movement share the surrounding transaction; in-memory creation follows the same behavior.
- The authenticated API passes the creator identity and audits the opening quantity. Integration coverage verifies opening inventory appears in history.

## Verification

- `npm run build` — passed.
- PostgreSQL product repository test and API integration test — passed.
- `npm test` — passed.

## Runtime note

- Live PostgreSQL migration and transaction execution remain unverified because no database connection is available in this workspace.

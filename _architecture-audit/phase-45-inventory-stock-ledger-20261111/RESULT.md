# Phase 45 — Inventory stock movement ledger

## Delivered

- Added tenant scoped `receive` and `issue` stock movements with actor, reason, quantity, signed delta, stock after, timestamp, and idempotency key.
- Added an in-memory implementation and PostgreSQL migration version 5. PostgreSQL writes update product stock and append the movement in the same transaction; concurrent updates apply the signed delta atomically.
- Added `POST /api/products/:id/stock-movements` and `GET /api/products/:id/stock-movements`, limited to inventory and admin roles. Read and write operations are audited without copying the reason into audit details.
- Rejects insufficient stock, invalid movement values, idempotency key reuse for a different operation, and direct edits to `stock`. Products with ledger history cannot be deleted in PostgreSQL.
- Updated API documentation and integration coverage for receiving, issuing, insufficient stock, idempotency replay/conflict, history access, role checks, and direct stock edit rejection.

## Verification

- `npm run build` — passed.
- `npm test` — passed, including the API integration test and PostgreSQL repository/database unit tests.
- A second build and direct API integration run after the final delete-history guard — passed.
- `git diff --check` reports only the pre-existing trailing blank lines in `core/container/service-container.ts`, `core/product/brain/product-brain.ts`, `core/rag/context/sales-context.ts`, and `core/sales/offer/offer-engine.ts`; no new whitespace errors were introduced.

## Runtime note

No live PostgreSQL connection was configured for this work, so migration version 5 and PostgreSQL transaction behavior were not exercised against a running database. They are covered by compilation and existing fake-database tests; production rollout still requires `npm run db:migrate` against the configured database.

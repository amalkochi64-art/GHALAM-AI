# Phase 52 — PostgreSQL integration coverage

## Delivered

- Added `npm run test:database`, covering migrations 1–5, repeatable migration execution, opening inventory, movement transaction/idempotency, insufficient-stock rollback, direct stock-edit rejection, and tenant isolation with overlapping product IDs.
- The integration test uses unique tenant/product identifiers and removes only its own test rows.
- GitHub Actions now provisions a temporary PostgreSQL 16 service and runs the integration suite after the existing build and tests.
- Documented local PostgreSQL integration test instructions.

## Verification

- `npm run build` — passed; the new integration suite type-checks.
- `npm test` — passed.
- The database integration suite itself was not run locally because Docker Desktop's Linux engine is unavailable and no `DATABASE_URL` is configured. CI will run it against its PostgreSQL service; hosted CI evidence is pending.

# Test Coverage Report

## Commands verified

- `npm run build` — passed during phase 50.
- `npm test` — passed during phase 50, including JWT/API integration, tenant, sales, RAG, memory, PostgreSQL adapter, audit, and transaction tests.
- Targeted stock tests covered product input validation, PostgreSQL product repository boundaries, and API movement/history behavior.

## Test discovery caution

The repository contains archived and pre-edit test copies under `_architecture-backup` and `_architecture-audit`. Those are records and are not active test cases. `npm test` is an explicit script chain in `package.json`; newly added tests must be added to that chain to run in CI.

## Gaps

- No live database integration suite or migration test is currently part of `npm test`.
- No frontend, load/performance, backup/restore, security scanning, or external-provider sandbox suite exists.
- A hosted GitHub Actions run has not yet been observed; the workflow is configured but awaits repository hosting execution.

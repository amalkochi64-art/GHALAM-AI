# GHALAM-AI Engineering Instructions

## Required working method
- Treat the checked-out working tree as valuable user work. Start by recording `git branch --show-current`, `git rev-parse HEAD`, and `git status --short`.
- Never use `git reset --hard`, `git clean`, broad restore commands, or overwrite/delete untracked, modified, or deleted files to make the tree look clean. Never delete `_architecture-audit`, `_architecture-backup`, or `_finalization-backup`.
- Before changing a file, read the complete relevant implementation and its tests. Reproduce the defect or explain why it is deterministically defective. Make the smallest justified change and add a regression test.
- Do not replace real business logic with mocks, stubs, hard-coded success, or weaker assertions. Do not remove tests to obtain a green run.
- Tenant identity and actor identity must come from verified authentication context, not client-controlled request fields. All persistent reads/writes must be tenant-scoped.
- Keep approval checks, durable audit events, transaction boundaries, idempotency, and rollback semantics intact. Never run destructive tests or migrations against production data.

## Verification gates
- Run `npm run verify` after source changes. It runs the TypeScript build and the complete configured test suite; stop and repair regressions before continuing.
- Run `npm run verify -- --postgres` only when `DATABASE_URL` is configured for a dedicated disposable test database. This runs migrations and the live PostgreSQL integration test. A mocked/unit test is not proof of a live database connection.
- Do not claim production readiness based only on compilation or in-memory tests. Confirm PostgreSQL, deployment configuration, secrets, observability, backup/restore, and security controls separately.
- Before finishing, report exact files changed, commands executed, pass/fail counts, skipped checks, and unresolved blockers. Never state a command passed unless its exit code was zero.

## Scope and communication
- Make real source changes when a reproducible defect exists; a report or checklist is not a substitute for a repair.
- Preserve current architecture unless a measured defect requires a change. Do not silently rename modules, change public APIs, or introduce new external services.
- Communicate with the project owner in Persian. Ask before production deployment, pushing to the default branch, deleting data, or changing credentials.

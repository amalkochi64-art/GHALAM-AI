# Phase 39 — API mutation audit coverage

Date: 2026-11-11
Branch: `work/ghalam-ai-completion-20261031`
Starting HEAD: `5aa2f9615a055b2f1af7974d7af9b4d30b64954a`

## Changes
- Added STARTED and terminal SUCCEEDED/FAILED audit events around product create/update/delete, approval, RAG knowledge creation, and customer creation.
- Added tenant/actor attribution to denied RBAC checks for protected API routes.
- Kept audit details free of message bodies, customer profile fields, and request payloads.
- API integration tests now exercise the mutating routes, rejected duplicate product create, admin-only audit reads, tenant isolation, and non-PII audit details.

## Validation
- `npm run build` — passed.
- `npm exec -- tsx core/database/postgres-audit-store-test.ts` — passed.
- `npm exec -- tsx apps/api/src/api-auth-test.ts` — passed with localhost execution permitted.
- `npm test` — passed after the final changes.

## Remaining audit work
- These events use separate transactions from business mutations. If terminal audit persistence fails after a mutation commits, the API returns `AUDIT_FINALIZATION_FAILED` while the preceding STARTED event remains. A transactional outbox is needed to make business writes and final audit events atomic.
- Audit coverage is at the authenticated API layer; direct service calls and mutations from future modules need audit integration.
- Live PostgreSQL migration/durability remains unverified in this environment.

## Recovery
Pre-edit copies, starting Git status, branch and HEAD are retained in this directory.

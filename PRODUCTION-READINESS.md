# Production Readiness

**Current status: NOT READY for production deployment.**

## Verified checkpoint — 2026-12-23

GitHub Actions CI run `51369239631` (run 65), on branch `repair/hr-postgres-20261222` at commit `d9bc4802127beffe7f9b3adf5777574398a6d3a8`, completed successfully.

Verified in the hosted CI environment:
- TypeScript production build.
- Complete configured automated test suite.
- Production Docker image build.
- Docker Compose configuration validation.
- Database migrations against a disposable PostgreSQL 16 service.
- PostgreSQL integration tests for trade cycle, inventory valuation, double-entry journal/trial balance, offline sync inbox, executive dashboard, and HR employee/contract workflows.
- `npm ci` output reported 0 dependency vulnerabilities; this is not a comprehensive security assessment.

## Present in the repository

- JWT-protected API and tested tenant-scoped core paths.
- PostgreSQL migration runner and tested persistence repositories.
- Product, customer, sales/trade-cycle, stock ledger, HR employee/contract, dashboard aggregation, RAG, audit, and offline durable queue foundations.
- Docker Compose deployment definition and CI workflow.

## Required before production approval

1. Provision and verify a production PostgreSQL instance; apply reviewed migrations and validate backups/restore. CI's disposable database is not the store's live database.
2. Configure trusted identity issuance, MFA/session lifecycle as required, production secrets, and signing-key rotation.
3. Complete threat modeling, tenant/RBAC review, dependency/container/SAST scanning, and remediate critical/high findings.
4. Replace process-local rate limiting and development fallbacks with shared production infrastructure before horizontal scaling.
5. Implement encrypted backups and prove restore and disaster-recovery procedures against documented RPO/RTO.
6. Set up centralized logs, metrics, traces, alerting, incident ownership, and availability targets.
7. Run multi-instance, load, concurrency, and deployment rollback rehearsals.
8. Complete accounting/payroll legal and business-rule review; do not treat current finance/HR foundations as full regulatory compliance.
9. Validate LAN multi-device offline behavior and cloud replication under real network interruptions.
10. Configure and test real AI provider credentials and any external messaging/payment/social accounts securely.
11. Confirm data retention, privacy, support, finance, and integration requirements with the business owner.

See [COMPLETION-ROADMAP.md](COMPLETION-ROADMAP.md) and [COMPLETE-MODULE-INVENTORY.md](COMPLETE-MODULE-INVENTORY.md).
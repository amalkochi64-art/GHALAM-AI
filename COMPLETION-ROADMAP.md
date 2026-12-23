# Completion Roadmap

The roadmap distinguishes verified CI foundations from production acceptance. No completion percentages are inferred.

| Priority | Work | Acceptance evidence |
|---|---|---|
| P0 | Production PostgreSQL, secure identity, secret/key lifecycle | Dedicated production-like environment; migrations and tenant-isolation suite; key rotation and session tests; no production data used for destructive tests. |
| P0 | Security and dependency audit | Threat model, tenant/RBAC review, SAST/dependency/container scan, remediation of critical/high findings, and repeatable CI checks. CI's npm install reported 0 vulnerabilities, but this is not a complete security audit. |
| P1 | Complete accounting and HR domain rules | Reviewed chart of accounts, AP/AR, reconciliation, tax/period close and statements; payroll, attendance, leave, benefits and statutory tests. |
| P1 | Complete inventory and procurement | Warehouses, transfers, cycle counts, reorder controls, supplier lifecycle and purchase approvals with end-to-end tenant/authorization tests. |
| P1 | AI task/agent governance | Tenant-bound permission, risk, approval, timeout, execution, retry, and error-audit tests; live provider tests only with secure credentials. |
| P2 | LAN-first offline operation and cloud replication | Multi-device LAN tests during WAN loss, secure device identity, conflict review, idempotent reconciliation, cloud recovery and data-integrity evidence. |
| P3 | Responsive management and employee web applications plus mobile apps | Accessible end-to-end workflows across supported browsers and real devices. |
| P4 | Support, SLA, notifications, marketing and omnichannel | Tested ticket lifecycle, human queues, escalation and authorized provider sandbox adapters. |
| P5 | SaaS provisioning, entitlements, billing, white-label and marketplace | Reviewed commercial rules, tenant lifecycle, payment sandbox, security and billing tests. |
| P6 | Operations and resilience | Shared queue/cache for multi-instance deployment, centralized observability, encrypted backup, successful restore drill, load/SLO tests, deployment and rollback rehearsal. |

## Verified checkpoint — 2026-12-23

GitHub Actions run `51369239631` on commit `d9bc4802127beffe7f9b3adf5777574398a6d3a8` passed TypeScript build, complete automated tests, Docker image build, Compose validation, migrations, and PostgreSQL 16 trade-cycle, offline-sync, executive-dashboard, and HR integration suites. This closes the CI disposable-database verification gap; it does not close production database or deployment requirements.

External credentials and production infrastructure remain separate acceptance requirements.
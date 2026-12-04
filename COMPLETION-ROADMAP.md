# Completion Roadmap

This roadmap tracks unverified work without assigning invented completion percentages.

| Priority | Work | Acceptance evidence |
|---|---|---|
| P0 | Run migration and tenant-isolation suite against a real disposable PostgreSQL instance | Automated database integration job passes migrations, CRUD, constraints, rollback, and tenant-boundary tests. |
| P0 | Complete security and dependency audit | Reviewed findings, fixed critical/high issues, and repeatable CI checks. |
| P1 | Complete AI task/agent governance, timeouts, and approval policy | Tenant-bound permission, risk, approval, execution, and error audit tests. |
| P2 | Purchasing, suppliers, warehouses, transfers, stock count, reorder | End-to-end purchase receipt to stock ledger with authorization and tenant tests. |
| P2 | Sales orders, invoices, contracts and finance | Domain rules reviewed; balanced journal and reconciliation tests before use with real funds. |
| P3 | Support tickets, queues, SLA, notifications, marketing workflows | Tested lifecycle APIs and provider adapters against authorized sandbox accounts. |
| P4 | Responsive management/employee web applications and mobile apps | Accessible end-to-end workflows and device/browser test evidence. |
| P5 | SaaS provisioning, entitlements, billing, white-label, marketplace | Reviewed pricing and tenant lifecycle; payment sandbox and security tests. |
| P6 | Shared cache/queue, monitoring, backup/restore, deployment and load tests | Multi-instance tests, successful restore drill, measured SLOs, and deployment rollback evidence. |

The order may change when a dependency requires it. External credentials and production infrastructure remain separate acceptance requirements.

# Project Gap Analysis

## Verified in hosted CI

On 2026-12-23, commit `d9bc4802127beffe7f9b3adf5777574398a6d3a8` passed GitHub Actions run `51369239631` (run 65) on branch `repair/hr-postgres-20261222`. The job built the TypeScript project and production Docker image, validated Docker Compose, ran the full automated suite, applied migrations against a disposable PostgreSQL 16 service, and passed the PostgreSQL trade-cycle, offline-sync, executive-dashboard, and HR integration suites.

The PostgreSQL integration evidence includes:
- Customer → sales order → inventory.
- Supplier → purchase → goods receipt → invoice → payment.
- Sales invoice → customer payment → sales return → refund.
- Purchase return → supplier credit → refund.
- Stock adjustment and valuation.
- Double-entry journal balance, trial balance, base-currency lock, idempotency, rollback, and tenant isolation.
- Durable offline queue → PostgreSQL inbox synchronization, with commands retained in pending-review state.
- Executive dashboard aggregates, date-range validation, RBAC, and tenant isolation.
- HR employee/contract API, lifecycle, constraints, audit, RBAC, and tenant isolation.

This is meaningful live database integration evidence against a disposable CI database. It is not a connection test against the store's own database or a production database. Provider tests use mocked responses; no real Gemini/OpenAI credential was exercised.

## Remaining high-priority work

1. **Production database and identity:** provision a dedicated production PostgreSQL service, configure secure secrets, trusted identity issuance, key rotation, session lifecycle, and controlled migrations. Do not reuse the CI database.
2. **Accounting completion:** review chart of accounts, AP/AR controls, bank reconciliation, tax treatment, fiscal periods, close process, financial statements, and audit requirements with the business owner/accountant. Existing balanced-journal and trial-balance tests do not establish full accounting compliance.
3. **HR completion:** implement and test payroll, attendance, leave, benefits, statutory rules, payslips, and approvals only after jurisdiction and payroll rules are confirmed.
4. **Inventory completion:** add warehouses, transfers, cycle counts, reorder levels, purchasing approvals, supplier master lifecycle, and forecasting.
5. **Offline/LAN/cloud operation:** validate multiple devices on a real local network, secure device identity, local server availability, network interruption, conflict review, idempotent reconciliation, cloud replication, and recovery. Current sync deliberately stores commands for review; it does not prove automatic business-command replay.
6. **Security and scale:** perform a reviewed application threat model, authorization/tenant-boundary audit, secret and key management review, rate-limit redesign for multiple replicas, dependency/SAST scanning, load tests, and concurrency tests.
7. **User-facing applications:** build responsive owner/manager/employee/sales interfaces and Android/iOS clients, with accessibility and end-to-end workflow tests.
8. **Operational resilience:** implement encrypted backups, restore drills, centralized logs/metrics/traces, alerting, incident ownership, deployment automation, rollback, and defined RPO/RTO/SLO targets.
9. **External integrations:** add official messaging/social/payment/email adapters only with authorized business accounts, sandbox validation, webhook verification, retry/idempotency, and credential rotation.

## External verification requirements

- Production PostgreSQL credentials and a dedicated safe environment are required for production database acceptance.
- Real AI provider keys are required for live Gemini/OpenAI acceptance; never paste keys into chat or source control.
- Authorized provider accounts and sandbox credentials are required before asserting external channel/payment integrations.
- Production hosting, DNS/TLS, identity, backup storage, operational ownership, privacy/retention rules, and recovery objectives are required before production approval.

No module is complete solely because a directory, skill, prototype, mock, or backup copy exists.
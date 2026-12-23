# Module Inventory

Status is evidence-based. **Verified** means the implementation and its automated test path passed in the hosted CI run identified below. **Partial** means a real foundation exists but the full business or operational lifecycle is not complete. CI verification uses disposable infrastructure and is not proof of production deployment.

## Latest verification evidence

- Branch: `repair/hr-postgres-20261222`
- Source commit tested: `d9bc4802127beffe7f9b3adf5777574398a6d3a8`
- GitHub Actions CI run: `51369239631` (run 65) — **success**
- CI ran a PostgreSQL 16 service, TypeScript build, complete unit/integration suite, migrations, trade-cycle integration, offline-sync integration, executive-dashboard integration, and HR integration.
- `npm ci` reported 0 dependency vulnerabilities in the CI install output. This is not a full security audit.

| Domain | Status | Verified boundary / remaining gap |
|---|---|---|
| AI kernel, brain, orchestrator, runtime | Verified core | Core and end-to-end tests pass; no general durable task scheduler or model lifecycle service. |
| Intent classification | Partial | Local fallback plus OpenAI/Gemini provider adapters and mock-based tests; real provider credentials, live calls, model governance, usage controls, and billing are not verified. |
| Tenant context and isolation | Verified for implemented paths | Tests cover API identity and tenant boundaries across product, customers, sales/trade-cycle, inventory, RAG, approvals, HR, dashboards, and offline sync; future modules remain out of scope. |
| Authentication and API RBAC | Partial | JWT verification and endpoint authorization are tested, including HR; trusted identity issuance, user lifecycle, session/device management, MFA, and key rotation remain outstanding. |
| Product catalog and search | Verified core | Tenant-scoped repository and API paths have automated tests. |
| Inventory and procurement | Partial | Idempotent stock ledger, supplier-to-purchase-to-goods-receipt-to-invoice-to-payment, returns, stock adjustment, valuation, rollback, and tenant isolation pass PostgreSQL integration tests. Warehouses, inter-warehouse transfers, cycle counts, reorder planning, and forecasting are not verified. |
| CRM customer profiles | Partial | Tenant-scoped customer persistence and customer-to-sales flows are tested; segmentation, full customer service history, and CRM dashboard workflows remain incomplete. |
| Sales and trade cycle | Partial | Customer-to-sales-order-to-inventory, sales invoice/payment/return/refund, purchase cycle, idempotency, and tenant isolation pass PostgreSQL integration tests. Full quotation/contract lifecycle and all payment-provider integrations are not verified. |
| Finance and accounting | Partial | Double-entry journal balance, trial balance, base-currency lock, stock valuation, trade-cycle accounting, idempotency, and rollback pass PostgreSQL integration tests. Full chart-of-accounts governance, bank reconciliation, tax rules, period close, audited financial statements, and production controls remain unverified. |
| HR | Partial | Authenticated employee and employment-contract API, create/read/update/status lifecycle, constraints, RBAC, audit, and tenant isolation pass PostgreSQL integration tests. Payroll, attendance, leave, benefits, and statutory reporting are not verified. |
| Executive dashboards | Partial | Financial/operational aggregates, date validation, RBAC, and tenant isolation pass PostgreSQL integration tests; frontend dashboards and production analytics are absent. |
| Offline durability and cloud sync | Partial | SQLite durable queue, idempotency, cross-process recovery, API authorization, conflict detection, and PostgreSQL inbox sync to pending-review status pass tests. Automatic execution of synced commands is deliberately not implied; LAN multi-device operation, conflict-review UI, cloud deployment, and real network interruption/recovery tests remain outstanding. |
| Approval and audit | Verified foundation | Tenant-scoped approvals and audit events are tested; policy editor, immutable retention, and production audit operations remain incomplete. |
| Knowledge and RAG | Verified core | Tenant-specific retrieval, persistence, and semantic-search tests pass; complete document ingestion/versioning and PDF workflows remain incomplete. |
| Customer support/tickets/SLA | Partial concepts only | Intent/classification concepts exist; no verified ticket lifecycle, queues, SLA, or CSAT API. |
| Marketing/campaign publishing | Partial concepts only | No verified social publishing, provider authorization, or campaign ROI integration. |
| Omnichannel integrations | Not implemented | No production adapters or authorized provider connections verified. |
| Web/mobile dashboards | Not implemented | No production frontend workspace or Android/iOS applications verified. |
| SaaS plans, billing, tenant portal | Not implemented | Tenant context exists; provisioning, entitlements, billing, and organization portal do not. |
| Agent marketplace | Not implemented | No verified registration, deployment, versioning, or billing service. |
| Operations and deployment | Partial | Docker production image build, Compose validation, and hosted CI against disposable PostgreSQL 16 pass. No production deployment, centralized SLO monitoring, multi-instance queue/cache, or rollback rehearsal verified. |
| Backup and disaster recovery | Not implemented | No verified encrypted backup/restore implementation or restore drill. |

See [PROJECT-GAP-ANALYSIS.md](PROJECT-GAP-ANALYSIS.md), [COMPLETION-ROADMAP.md](COMPLETION-ROADMAP.md), and [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md).
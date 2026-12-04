# Module Inventory

Status is evidence-based: **Verified** means a local implementation and executable test path exist; **Partial** means only some foundation or domain paths exist; **Not implemented** means no verified production path was found in the current application.

| Domain | Status | Current evidence / boundary |
|---|---|---|
| AI kernel, brain, orchestrator, runtime | Verified core | Local integration and final-system tests pass; no general task scheduler or model lifecycle service. |
| Intent classification | Partial | Local fallback and optional OpenAI intent adapter; no model registry, usage billing, or full provider governance. |
| Tenant context and isolation | Verified for implemented paths | Tenant tests cover product, memory, RAG, approvals, customers, API identity, and inventory history; not all future modules. |
| Authentication and API RBAC | Partial | JWT verification and endpoint role checks exist; token issuance, user lifecycle, sessions, and device management are external/not present. |
| Product catalog and search | Verified core | Tenant-scoped repository and ranking pipeline. |
| Inventory stock ledger | Verified core | Opening, receive, issue, idempotency, history, tenant/API role coverage; no warehouse, transfer, purchasing, forecast, or stock count module. |
| CRM customer profiles | Partial | Tenant-scoped profile create/read and PostgreSQL repository; no full segmentation or CRM dashboard. |
| Sales leads and offers | Partial | Sales pipeline, offer flow, and approval foundation; no full order, invoice, contract, or payment lifecycle. |
| Approval and audit | Verified foundation | Tenant-scoped approvals and audit events, including API mutations; no policy editor or retention/immutability controls. |
| Knowledge and RAG | Verified core | Tenant-specific knowledge retrieval with persistence and semantic-search tests; document ingestion/versioning and PDF workflow remain incomplete. |
| Finance and accounting | Not implemented as active application path | Legacy finance source paths are absent from current tree; no verified ledger, AP/AR, reconciliation, or financial reports. |
| HR and payroll | Not implemented | No verified application services or API. |
| Customer support/tickets/SLA | Partial prototypes only | Support intent/classification concepts exist; no verified ticket lifecycle, queues, SLA, or CSAT API. |
| Marketing/campaign publishing | Partial concepts only | No verified social publishing or campaign ROI integration. |
| Omnichannel integrations | Not implemented | No production adapters or authorized provider connections verified. |
| Web/mobile dashboards | Not implemented | No frontend workspace or Android/iOS application found. |
| SaaS plans, billing, tenant portal | Not implemented | Tenant context exists; lifecycle, entitlements, billing, and organization portal do not. |
| Agent marketplace | Not implemented | No verified registration, deployment, versioning, or billing service. |
| Operations and deployment | Partial | Health endpoints, Docker PostgreSQL service, and local CI workflow exist; no hosted CI run, deployment workflow, distributed queue/cache, or SLO monitoring verified. |
| Backup and disaster recovery | Not implemented | No verified backup/restore implementation or restore drill. |

See [PROJECT-GAP-ANALYSIS.md](PROJECT-GAP-ANALYSIS.md) for the outstanding work and [TEST-COVERAGE-REPORT.md](TEST-COVERAGE-REPORT.md) for test evidence.

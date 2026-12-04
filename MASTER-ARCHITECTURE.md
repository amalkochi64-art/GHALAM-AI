# GHALAM-AI Master Architecture

## Current architecture

GHALAM-AI is a TypeScript business automation API and domain core. `apps/api` exposes authenticated Express endpoints; `core` contains product, tenant, AI, RAG, customer, approval, audit, sales-pipeline, and persistence logic; `agents` contains the sales execution adapter. PostgreSQL is the optional persistent runtime selected by `DATABASE_URL`; development can use in-memory repositories. `docker-compose.yml` provisions PostgreSQL only.

## Established paths

- API authentication verifies signed HS256 JWTs and binds tenant and actor to token claims.
- Product catalog, approvals, customers, sales leads, knowledge, audit events, semantic memory, and conversation history have tenant-scoped persistence paths.
- AI processing routes through the kernel/runtime/orchestrator, with local intent classification and optional OpenAI intent classification.
- Product stock is changed through an idempotent stock movement ledger; opening quantities are recorded on product creation.
- Approval and audit records support human authorization and traceable mutations.

## Design constraints

- Never infer a tenant from request data or fall back to a default tenant.
- Do not report external provider, database, or deployment availability without a real connection check.
- High impact operations require explicit authorization and auditable outcomes.
- Durable, distributed behavior requires infrastructure beyond the in-process development adapters.

## Current gaps

The current repository is not a complete ERP or production SaaS deployment. The modules and infrastructure still missing or partial are tracked in [PROJECT-GAP-ANALYSIS.md](PROJECT-GAP-ANALYSIS.md), [COMPLETE-MODULE-INVENTORY.md](COMPLETE-MODULE-INVENTORY.md), and [COMPLETION-ROADMAP.md](COMPLETION-ROADMAP.md).

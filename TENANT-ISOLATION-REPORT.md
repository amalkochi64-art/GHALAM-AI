# Tenant Isolation Report

## Verified execution paths

- JWT principal binds `tenantId` and subject; tenant fields supplied by request bodies do not replace it.
- Product listing and lookup, product mutation, customer profiles, approvals, audit events, knowledge/RAG, conversation history, and inventory movement history are tenant scoped.
- Executable tests include repository/service tenant tests, AI TenantContext propagation, API token scoping, and cross-tenant inventory-history rejection.

## Limits

- The tests do not yet cover modules that are absent or future work: organizations/branches, finance, HR, warehouses, files, distributed caches, and background jobs.
- PostgreSQL was not running during local verification; database isolation queries were tested using repository tests and must also pass against a real disposable database.
- This report is not a claim that all potential tenant leakage paths have been proven absent.

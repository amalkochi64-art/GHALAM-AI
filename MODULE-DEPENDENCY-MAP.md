# Module Dependency Map

```text
Identity issuer (external) -> JWT verification -> TenantContext + RBAC
                                           -> API routes
API routes -> domain services -> repositories -> PostgreSQL / development memory
     |              |                    |
     |              +-> Product -> stock movement ledger
     |              +-> Sales -> approvals -> audit events
     |              +-> Customer profiles
     |              +-> Knowledge -> RAG / semantic retrieval
     +-> AI Kernel -> Brain / intent -> Orchestrator -> agents / sales pipeline

Production-only dependencies not yet verified:
Shared rate limiter, queue/jobs, object storage, email/messaging providers,
payment provider, observability backend, backup storage, deployment platform.
```

The PostgreSQL path is selected through `DATABASE_URL`. API writes that require an audit record use transaction-aware persistence, while development without PostgreSQL is process-local and not suitable for durable production use.

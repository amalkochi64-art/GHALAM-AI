# Security Audit — Current Engineering Findings

## Verified controls

- JWT verification requires a configured secret and validates signature, issuer, audience, expiry, subject, tenant and supported role claims.
- API tenant identity is derived from the authenticated principal; mutation authorization is checked by role.
- Tenant-scoped repositories include tenant predicates and the API tests cover cross-tenant product, customer, approval, knowledge, conversation, and inventory-history cases.
- Mutations and authorization denials write tenant-scoped audit events. Audit details avoid customer/message payloads and stock movement reason text.
- API rate limiting is present and request bodies are bounded by the API parser.
- Stock changes are constrained to the movement operation; quantities are integral and cannot take stock below zero.

## Outstanding controls and limits

- JWT issuance and identity lifecycle are not implemented here; production must use a trusted issuer and managed signing secret.
- Rate limiting uses process memory and is not coordinated across replicas.
- No live PostgreSQL security review, penetration test, dependency vulnerability scan, key rotation drill, or hosted deployment test is evidenced in this workspace.
- Backup encryption, restore authorization, retention, incident response, and disaster recovery remain unimplemented.
- External provider integrations must use official APIs, least-privilege credentials, redacted logs, and sandbox tests before production claims.

This document records implementation evidence, not a certification or penetration-test result.

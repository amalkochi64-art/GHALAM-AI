# Production Readiness

**Current status: Not ready for production deployment.** Local build and automated tests pass, but required external and operational evidence is missing.

## Present

- TypeScript build and local test suite.
- JWT-protected API, tenant-scoped core paths, PostgreSQL migration runner, health endpoints, and Docker PostgreSQL service definition.
- GitHub Actions CI workflow configuration.

## Required before production

- Provision a managed PostgreSQL instance, configure secrets securely, apply migrations, and run database integration tests.
- Configure trusted identity issuance and production key management/rotation.
- Replace process-local rate limiting before horizontal scaling.
- Set up centralized logs/metrics/traces, alerting, incident ownership, and availability targets.
- Implement encrypted backups and prove restore and disaster-recovery procedures.
- Run dependency/security review, load tests, and deployment rollback rehearsal.
- Confirm data retention, privacy, support, finance, and integration requirements with the business owner.

See [COMPLETION-ROADMAP.md](COMPLETION-ROADMAP.md) for acceptance criteria.

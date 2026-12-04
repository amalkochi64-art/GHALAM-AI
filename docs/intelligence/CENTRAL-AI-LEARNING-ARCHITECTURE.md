# GHALAM-AI Central Intelligence and Governed Learning

**Implementation slice:** Phase 33 — Central Intelligence Foundation
**Captured base:** `work/ghalam-ai-completion-20261031` at `5aa2f9615a055b2f1af7974d7af9b4d30b64954a`
**Implementation location:** `core/intelligence/`

## Objective

Make the central AI a governed director for specialist agents and establish an auditable learning loop. Specialist agents are registered with explicit capabilities and autonomy ceilings. The director validates the tenant, selects only an available candidate, checks tenant authorization, applies risk policy, and either requests human approval or invokes the registered executor.

Learning is evidence-driven. Executed tasks create tenant-scoped experience records. Repeated signals can become *proposals* only after a minimum evidence threshold. Proposals require an authorized manager decision before they can be marked approved. This code does not silently edit prompts, permissions, business rules, model weights, or production data.

## Components added

| Component | Responsibility |
|---|---|
| `AgentRegistry` | Agent identity, version, capabilities and autonomy metadata |
| `IntelligencePlanner` | Planner contract, independent of the model provider |
| `CapabilityPlanner` | Deterministic safe fallback for capability routing |
| `ModelAssistedPlanner` | Structured model routing with candidate allow-list validation and reduced-confidence fallback |
| `IntelligencePolicy` | Blocks observe-only agents and requires approval for non-low risk, writes, external/irreversible side effects, low-confidence plans or approval-only agents |
| `CentralIntelligenceDirector` | Tenant validation, agent selection, authorization, policy, approval routing, execution and audit |
| `LearningEngine` | Experience capture, feedback, repeated-signal proposals and manager-gated proposal transitions |
| `PostgresLearningRepository` | Tenant-filtered durable repository adapter |
| `001_ai_learning.sql` | Additive SQL schema for experiences and learning proposals |

## Safety invariants

1. Every task carries a `TenantContext`; a missing or mismatched context is rejected.
2. Agent authorization is checked for the requesting tenant before execution. The registry alone is not an authorization system.
3. The planner may choose only an agent in the candidate set supplied by the registry.
4. A model-planning failure falls back deterministically with confidence capped at `0.7`; the default policy therefore sends the task to approval rather than treating fallback as high confidence.
5. `medium`, `high` and `critical` tasks are not run autonomously. Any data write, external side effect or irreversible action also requires approval.
6. Experience records and proposals are tenant scoped. No cross-tenant/global learning promotion is implemented in this slice.
7. Experience summaries redact common credential patterns and deliberately avoid storing raw task input/output in the director's learning capture.
8. Repeated observations produce a proposal, not an automatic change to agent behavior. Proposal creation is currently an explicit `proposeRepeatedLearning` call; no scheduled analyzer is wired yet.

## Learning lifecycle

`task execution -> tenant-scoped experience -> operator feedback -> repeated evidence -> proposed learning -> authorized manager approval`

An approved proposal is a governed knowledge artifact only. Publishing it into a prompt, policy or agent skill is a separate versioned deployment step with evaluation and rollback. Model-weight training/fine-tuning is not implemented here.

## Persistence and production wiring — not yet complete

- `InMemoryLearningRepository`, `InMemoryIntelligenceAuditSink` and `InMemoryApprovalGateway` are test/local adapters only. They are volatile and must not be used as production persistence or authorization.
- `PostgresLearningRepository` and its SQL migration are implemented as an adapter, but the migration is **not wired into the current project's database migration runner in this captured archive**. It must be integrated as the next migration after inspecting the current local `PostgresDatabase` implementation and migration version.
- The SQL uses tenant predicates and composite tenant keys. Database Row-Level Security is not enabled by this change; application authorization and tenant-scoped SQL remain required.
- Existing `AIKernel`, `CoreAdapter`, `AIOrchestrator`, and existing business agents are intentionally not rewritten or silently replaced here. The captured archive predates the newer local PostgreSQL/test work reported on 2026-11-12. Wiring this director into the live API must be done against that current checkout, with the real PostgreSQL adapter, existing ApprovalService/RBAC and real agent executors.
- The model planner is an adapter contract, not a configured live LLM provider. No API key or model endpoint is embedded in this change.
- A scheduled learning analyst, cross-agent evaluation, model cost/latency routing, long-term retention/deletion policy, distributed locking and durable idempotency are future integration gates.

## Validation performed for this slice

Command (executed with the globally installed TypeScript compiler and an isolated empty `typeRoots`, because the archive does not contain a valid installed dependency tree):

```powershell
tsc --strict --target ES2022 --module commonjs --moduleResolution node --lib ES2022,DOM --skipLibCheck --typeRoots <empty-type-root> ...core/intelligence files...
node <compiled-output>/core/intelligence/central-intelligence-test.js
```

The focused TypeScript compilation passed and all 20 focused assertions passed. This does **not** certify the entire application build, root test suite, actual PostgreSQL migration, live model provider, or production readiness.

## Required integration sequence

1. Reconcile this additive slice against the current local checkout (reported to have later changes than this archive); preserve all local modifications/deletions.
2. Inspect the exact current `PostgresDatabase` migration mechanism and append the learning schema as the next migration; never run it against production as part of setup/testing.
3. Implement production `AgentAuthorization` against tenant RBAC/agent grants and `LearningApprovalAuthorizer` against manager permissions.
4. Implement `IntelligenceAuditSink` using the durable audit store. Do not substitute the in-memory sink in production.
5. Register actual sales, support, marketing, inventory, knowledge and other agents with precise capabilities and autonomy ceilings; connect their real executors.
6. Connect `ModelAssistedPlanner` to the current provider gateway with strict structured output, timeouts, cost limits, telemetry and prompt-injection-resistant task boundaries.
7. Wire the director into the current API/AI kernel behind a feature flag; preserve the existing sales flow until parity and negative authorization tests pass.
8. Run the new focused tests, existing 27-command root suite, API tests, tenant A/B adversarial tests and PostgreSQL integration suite against an isolated test database.
9. Enable bounded read-only traffic first. Enable writes only after approval, audit, idempotency, retries and rollback are verified.

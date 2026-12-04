import { createTenantContext } from "../tenant/tenant-context";
import { AgentRegistry } from "./agent-registry";
import { CentralIntelligenceDirector } from "./central-intelligence-director";
import { IntelligencePolicy } from "./intelligence-policy";
import { CapabilityPlanner } from "./planners/capability-planner";
import { ModelAssistedPlanner } from "./planners/model-assisted-planner";
import { InMemoryApprovalGateway } from "./memory/in-memory-approval-gateway";
import { InMemoryIntelligenceAuditSink } from "./memory/in-memory-audit-sink";
import { InMemoryLearningRepository } from "./memory/in-memory-learning-repository";
import { LearningEngine } from "./learning-engine";
import { IntelligenceTask, LearningProposal } from "./contracts";

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
    console.log("PASS:", message);
}

function expectThrows(run: () => unknown, expected: string, message: string): void {
    try {
        run();
    } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        assert(text.includes(expected), message);
        return;
    }
    throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main(): Promise<void> {
    const tenantA = createTenantContext("tenant-a", "manager-a");
    const tenantB = createTenantContext("tenant-b", "manager-b");
    const repository = new InMemoryLearningRepository();
    const audit = new InMemoryIntelligenceAuditSink();
    const approvals = new InMemoryApprovalGateway();
    const learning = new LearningEngine(repository, {
        canApprove: (context) => context.identityId.startsWith("manager-")
    });

    const registry = new AgentRegistry();
    registry.register({
        id: "sales-specialist",
        name: "Sales Specialist",
        version: "1.0.0",
        description: "Handles low-risk read-only sales research tasks.",
        capabilities: ["sales-research"],
        autonomy: "bounded",
        maxAutonomousRisk: "low",
        enabled: true
    });

    const director = new CentralIntelligenceDirector({
        registry,
        planner: new CapabilityPlanner(),
        authorization: {
            canExecute: (context) => context.tenantId === "tenant-a"
        },
        policy: new IntelligencePolicy(0.75),
        audit,
        approvalGateway: approvals,
        learning
    });

    let executions = 0;
    director.registerExecutor("sales-specialist", {
        execute: (task) => {
            executions += 1;
            return { accepted: true, requestId: task.requestId };
        }
    });

    const safeTask: IntelligenceTask = {
        requestId: "request-safe-001",
        tenantId: "tenant-a",
        tenantContext: tenantA,
        capability: "sales-research",
        goal: "Find relevant office chair options",
        input: { productCategory: "office-chair" },
        risk: "low",
        sideEffect: "none",
        learningSignalKey: "office-chair-search"
    };
    const safeResult = await director.run(safeTask);
    assert(safeResult.status === "completed", "Central Director routes and executes a permitted low-risk task");
    assert(executions === 1, "Registered specialist executor is called exactly once");

    const riskyTask: IntelligenceTask = {
        ...safeTask,
        requestId: "request-risky-001",
        risk: "high",
        sideEffect: "external"
    };
    const riskyResult = await director.run(riskyTask);
    assert(riskyResult.status === "approval_required", "High-risk external action requires approval before execution");
    assert(executions === 1, "High-risk task is not executed before approval");
    assert(approvals.requests.length === 1, "Approval gateway receives one tenant-scoped request");

    const writeTask = await director.run({
        ...safeTask,
        requestId: "request-write-001",
        sideEffect: "internal-write"
    });
    assert(writeTask.status === "approval_required", "Even a low-risk internal data write requires approval");
    assert(executions === 1, "Internal write remains unexecuted before approval");

    const deniedResult = await director.run({ ...safeTask, tenantId: "tenant-b", tenantContext: tenantB, requestId: "request-denied-001" });
    assert(deniedResult.status === "blocked" && deniedResult.reason === "TENANT_AGENT_ACCESS_DENIED", "Tenant authorization blocks an agent not granted to that tenant");
    assert((await learning.listExperiences(tenantB)).length === 0, "Tenant B cannot read Tenant A learning experiences");

    for (let i = 1; i <= 2; i += 1) {
        await learning.recordOutcome(tenantA, {
            id: `request-learning-${i}`,
            agentId: "sales-specialist",
            capability: "sales-research",
            learningSignalKey: "office-chair-search",
            outcome: "succeeded",
            inputSummary: "api_key=must-not-be-stored; query fields: productCategory",
            outputSummary: "resultType=object; resultKeys=matches"
        });
    }
    assert((await learning.listExperiences(tenantA)).length === 3, "Learning Engine records repeated tenant-local experiences");

    const stored = await learning.listExperiences(tenantA, { signalKey: "office-chair-search" });
    assert(stored.every((item) => !item.inputSummary.includes("must-not-be-stored")), "Learning summaries redact credential-like values");

    const proposal = await learning.proposeRepeatedLearning(
        tenantA,
        "office-chair-search",
        "Prioritize verified ergonomic chair options when this category is requested.",
        3
    );
    assert(Boolean(proposal && proposal.status === "proposed" && proposal.supportCount === 3), "Repeated evidence creates a proposal, not an automatic policy change");

    const pending = await learning.listProposals(tenantA);
    const proposalId = (pending[0] as LearningProposal).id;
    const approved = await learning.approveProposal(tenantA, proposalId);
    assert(approved.status === "approved" && approved.approvedBy === "manager-a", "Authorized manager approval promotes a learning proposal");
    assert((await learning.listProposals(tenantB)).length === 0, "Learning proposals remain tenant-isolated");

    expectThrows(
        () => repository.appendExperience(tenantB, {
            id: "tenant-cross-write", tenantId: "tenant-a", actorId: "manager-a",
            agentId: "sales-specialist", capability: "sales-research", outcome: "succeeded",
            feedbackScore: null, inputSummary: "x", outputSummary: "y", recordedAt: new Date()
        }),
        "TENANT_ISOLATION_VIOLATION",
        "Cross-tenant learning writes are rejected"
    );

    expectThrows(
        () => registry.register({
            id: "sales-specialist", name: "Duplicate", version: "1.0.0", description: "duplicate",
            capabilities: ["sales-research"], autonomy: "bounded", maxAutonomousRisk: "low", enabled: true
        }),
        "AGENT_ALREADY_REGISTERED",
        "Agent registry rejects duplicate agent identities"
    );

    assert(audit.list(tenantA).some((event) => event.type === "approval_requested"), "Director writes a tenant-scoped approval audit event");
    const safeFallbackPlanner = new ModelAssistedPlanner({
        proposeAgent: async () => ({ agentId: "unknown-agent", confidence: 1, rationale: "invalid selection" })
    });
    const fallbackPlan = await safeFallbackPlanner.plan(safeTask, registry.findByCapability("sales-research"));
    assert(fallbackPlan.confidence <= 0.7 && fallbackPlan.rationale.includes("SAFE_FALLBACK"), "Invalid model routing falls back with reduced confidence so policy requires human approval");
    const fallbackPolicy = new IntelligencePolicy(0.75).evaluate({
        agent: registry.get("sales-specialist")!,
        confidence: fallbackPlan.confidence,
        risk: "low",
        sideEffect: "none"
    });
    assert(fallbackPolicy.requiresApproval, "Reduced-confidence fallback cannot bypass the approval threshold");

    registry.setEnabled("sales-specialist", false);
    assert(registry.findByCapability("sales-research").length === 0, "Disabled agents remain registered but are excluded from routing");

    console.log("CENTRAL INTELLIGENCE TEST: PASS");
}

void main().catch((error) => {
    console.error("CENTRAL INTELLIGENCE TEST: FAIL", error);
    throw error;
});

import { assertTenantContext } from "../tenant/tenant-context";
import {
    AgentAuthorization,
    AgentExecutor,
    ApprovalGateway,
    DirectorRunResult,
    IntelligenceAuditSink,
    IntelligenceTask
} from "./contracts";
import { LearningEngine } from "./learning-engine";
import { redactSensitiveText } from "./redaction";
import { AgentRegistry } from "./agent-registry";
import { IntelligencePolicy } from "./intelligence-policy";
import { IntelligencePlanner } from "./contracts";

export interface CentralDirectorDependencies {
    registry: AgentRegistry;
    planner: IntelligencePlanner;
    authorization: AgentAuthorization;
    policy: IntelligencePolicy;
    audit: IntelligenceAuditSink;
    approvalGateway?: ApprovalGateway;
    learning?: LearningEngine;
}

function requireText(value: string, field: string): void {
    if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${field.toUpperCase()}_REQUIRED`);
}

function safeDetail(value: string): string {
    return redactSensitiveText(value, 500);
}

function summarizeKeys(value: Readonly<Record<string, unknown>>): string {
    return Object.keys(value).sort().slice(0, 40).join(",");
}

export class CentralIntelligenceDirector {
    private readonly executors = new Map<string, AgentExecutor>();

    constructor(private readonly dependencies: CentralDirectorDependencies) {}

    registerExecutor(agentId: string, executor: AgentExecutor): void {
        requireText(agentId, "agentId");
        if (!this.dependencies.registry.get(agentId)) throw new Error(`AGENT_NOT_REGISTERED:${agentId}`);
        if (this.executors.has(agentId)) throw new Error(`AGENT_EXECUTOR_ALREADY_REGISTERED:${agentId}`);
        this.executors.set(agentId, executor);
    }

    async run(task: IntelligenceTask): Promise<DirectorRunResult> {
        requireText(task.requestId, "requestId");
        requireText(task.tenantId, "tenantId");
        requireText(task.capability, "capability");
        requireText(task.goal, "goal");
        if (!task.input || typeof task.input !== "object" || Array.isArray(task.input)) {
            throw new Error("TASK_INPUT_MUST_BE_AN_OBJECT");
        }
        if (!["low", "medium", "high", "critical"].includes(task.risk)) {
            throw new Error("INVALID_TASK_RISK");
        }
        if (!["none", "internal-write", "external", "irreversible"].includes(task.sideEffect)) {
            throw new Error("INVALID_TASK_SIDE_EFFECT");
        }
        assertTenantContext(task.tenantContext, task.tenantId);
        requireText(task.tenantContext.identityId, "identityId");

        const registeredCandidates = this.dependencies.registry.findByCapability(task.capability);
        if (registeredCandidates.length === 0) {
            await this.audit(task, "execution_blocked", undefined, "NO_ENABLED_AGENT_FOR_CAPABILITY");
            return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, reason: "NO_ENABLED_AGENT_FOR_CAPABILITY" };
        }

        // Filter by tenant authorization before the planner/model sees any candidate metadata.
        const candidates = [];
        for (const candidate of registeredCandidates) {
            try {
                if (await this.dependencies.authorization.canExecute(task.tenantContext, candidate)) {
                    candidates.push(candidate);
                }
            } catch {
                await this.audit(task, "execution_blocked", candidate.id, "TENANT_AGENT_AUTHORIZATION_CHECK_FAILED");
                return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, agentId: candidate.id, reason: "TENANT_AGENT_AUTHORIZATION_CHECK_FAILED" };
            }
        }
        if (candidates.length === 0) {
            await this.audit(task, "execution_blocked", undefined, "TENANT_AGENT_ACCESS_DENIED");
            return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, reason: "TENANT_AGENT_ACCESS_DENIED" };
        }

        let plan;
        try {
            plan = await this.dependencies.planner.plan(task, candidates);
        } catch (error) {
            const reason = error instanceof Error ? error.message : "PLANNING_FAILED";
            await this.audit(task, "execution_blocked", undefined, safeDetail(reason));
            return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, reason: safeDetail(reason) };
        }

        if (!Number.isFinite(plan.confidence) || plan.confidence < 0 || plan.confidence > 1) {
            await this.audit(task, "execution_blocked", plan.agentId, "INVALID_PLAN_CONFIDENCE");
            return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, agentId: plan.agentId, reason: "INVALID_PLAN_CONFIDENCE" };
        }

        const agent = candidates.find((candidate) => candidate.id === plan.agentId);
        if (!agent) {
            await this.audit(task, "execution_blocked", plan.agentId, "PLANNER_SELECTED_UNAVAILABLE_AGENT");
            return { status: "blocked", requestId: task.requestId, tenantId: task.tenantId, agentId: plan.agentId, reason: "PLANNER_SELECTED_UNAVAILABLE_AGENT" };
        }

        await this.audit(task, "plan_created", agent.id, safeDetail(plan.rationale));
        const policy = this.dependencies.policy.evaluate({
            agent,
            confidence: plan.confidence,
            risk: task.risk,
            sideEffect: task.sideEffect
        });

        if (!policy.allowedToRun) {
            if (!policy.requiresApproval) {
                await this.audit(task, "execution_blocked", agent.id, policy.reason);
                return {
                    status: "blocked", requestId: task.requestId, tenantId: task.tenantId,
                    agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, reason: policy.reason
                };
            }
            if (!this.dependencies.approvalGateway) {
                await this.audit(task, "execution_blocked", agent.id, "APPROVAL_GATEWAY_NOT_CONFIGURED");
                return {
                    status: "blocked", requestId: task.requestId, tenantId: task.tenantId,
                    agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, reason: "APPROVAL_GATEWAY_NOT_CONFIGURED"
                };
            }
            let approval: { approvalId: string };
            try {
                approval = await this.dependencies.approvalGateway.requestApproval({
                    tenantId: task.tenantId,
                    requestId: task.requestId,
                    actorId: task.tenantContext.identityId,
                    agentId: agent.id,
                    reason: policy.reason,
                    risk: task.risk
                });
                requireText(approval?.approvalId ?? "", "approvalId");
            } catch {
                await this.audit(task, "execution_blocked", agent.id, "APPROVAL_REQUEST_FAILED");
                return {
                    status: "blocked", requestId: task.requestId, tenantId: task.tenantId,
                    agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, reason: "APPROVAL_REQUEST_FAILED"
                };
            }
            await this.audit(task, "approval_requested", agent.id, `approvalId=${approval.approvalId};${policy.reason}`);
            return {
                status: "approval_required", requestId: task.requestId, tenantId: task.tenantId,
                agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, approvalId: approval.approvalId
            };
        }

        const executor = this.executors.get(agent.id);
        if (!executor) {
            await this.audit(task, "execution_blocked", agent.id, "AGENT_EXECUTOR_NOT_REGISTERED");
            return {
                status: "blocked", requestId: task.requestId, tenantId: task.tenantId,
                agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, reason: "AGENT_EXECUTOR_NOT_REGISTERED"
            };
        }

        try {
            const result = await executor.execute(task);
            await this.audit(task, "execution_succeeded", agent.id, "EXECUTION_COMPLETED");
            await this.captureExperience(task, agent.id, "succeeded", result);
            return {
                status: "completed", requestId: task.requestId, tenantId: task.tenantId,
                agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, result
            };
        } catch (error) {
            const reason = error instanceof Error ? error.message : "AGENT_EXECUTION_FAILED";
            await this.audit(task, "execution_failed", agent.id, safeDetail(reason));
            await this.captureExperience(task, agent.id, "failed", { error: safeDetail(reason) });
            return {
                status: "failed", requestId: task.requestId, tenantId: task.tenantId,
                agentId: agent.id, rationale: plan.rationale, confidence: plan.confidence, reason: safeDetail(reason)
            };
        }
    }

    private async audit(
        task: IntelligenceTask,
        type: "plan_created" | "execution_blocked" | "approval_requested" | "execution_succeeded" | "execution_failed" | "learning_capture_failed",
        agentId: string | undefined,
        detail: string
    ): Promise<void> {
        await this.dependencies.audit.append(task.tenantContext, {
            tenantId: task.tenantId,
            actorId: task.tenantContext.identityId,
            requestId: task.requestId,
            type,
            agentId,
            detail: safeDetail(detail),
            occurredAt: new Date()
        });
    }

    private async captureExperience(
        task: IntelligenceTask,
        agentId: string,
        outcome: "succeeded" | "failed",
        result: unknown
    ): Promise<void> {
        if (!this.dependencies.learning) return;
        const resultKeys = result && typeof result === "object" ? Object.keys(result as Record<string, unknown>).sort().slice(0, 40).join(",") : typeof result;
        try {
            await this.dependencies.learning.recordOutcome(task.tenantContext, {
                id: task.requestId,
                agentId,
                capability: task.capability,
                learningSignalKey: task.learningSignalKey,
                outcome,
                inputSummary: `capability=${task.capability};goalLength=${task.goal.length};inputKeys=${summarizeKeys(task.input)}`,
                outputSummary: `resultType=${typeof result};resultKeys=${resultKeys}`
            });
        } catch (error) {
            const reason = error instanceof Error ? error.message : "LEARNING_CAPTURE_FAILED";
            await this.audit(task, "learning_capture_failed", agentId, safeDetail(reason));
        }
    }
}

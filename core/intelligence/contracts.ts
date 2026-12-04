import { TenantContext } from "../tenant/tenant-context";

export type IntelligenceRisk = "low" | "medium" | "high" | "critical";
export type AgentAutonomy = "observe" | "bounded" | "approval-required";
export type TaskSideEffect = "none" | "internal-write" | "external" | "irreversible";
export type ExperienceOutcome = "succeeded" | "failed";
export type ProposalStatus = "proposed" | "approved" | "rejected" | "retired";

export interface ManagedAgent {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description: string;
    readonly capabilities: readonly string[];
    readonly autonomy: AgentAutonomy;
    readonly maxAutonomousRisk: IntelligenceRisk;
    readonly enabled: boolean;
}

export interface IntelligenceTask<TInput extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>> {
    readonly requestId: string;
    readonly tenantId: string;
    readonly tenantContext: TenantContext;
    readonly capability: string;
    readonly goal: string;
    readonly input: TInput;
    readonly risk: IntelligenceRisk;
    readonly sideEffect: TaskSideEffect;
    readonly learningSignalKey?: string;
}

export interface AgentPlan {
    readonly agentId: string;
    readonly rationale: string;
    readonly confidence: number;
}

export interface IntelligencePlanner {
    plan(task: IntelligenceTask, candidates: readonly ManagedAgent[]): Promise<AgentPlan> | AgentPlan;
}

export interface AgentExecutor {
    execute(task: IntelligenceTask): Promise<unknown> | unknown;
}

export interface AgentAuthorization {
    canExecute(context: TenantContext, agent: ManagedAgent): Promise<boolean> | boolean;
}

export interface ApprovalGateway {
    requestApproval(input: {
        tenantId: string;
        requestId: string;
        actorId: string;
        agentId: string;
        reason: string;
        risk: IntelligenceRisk;
    }): Promise<{ approvalId: string }> | { approvalId: string };
}

export type AuditEventType =
    | "plan_created"
    | "execution_blocked"
    | "approval_requested"
    | "execution_succeeded"
    | "execution_failed"
    | "learning_capture_failed";

export interface IntelligenceAuditEvent {
    readonly tenantId: string;
    readonly actorId: string;
    readonly requestId: string;
    readonly type: AuditEventType;
    readonly agentId?: string;
    readonly detail: string;
    readonly occurredAt: Date;
}

export interface IntelligenceAuditSink {
    append(context: TenantContext, event: IntelligenceAuditEvent): Promise<void> | void;
}

export interface LearningExperience {
    readonly id: string;
    readonly tenantId: string;
    readonly actorId: string;
    readonly agentId: string;
    readonly capability: string;
    readonly learningSignalKey?: string;
    readonly outcome: ExperienceOutcome;
    readonly feedbackScore: number | null;
    readonly feedbackNote?: string;
    readonly inputSummary: string;
    readonly outputSummary: string;
    readonly recordedAt: Date;
}

export interface LearningProposal {
    readonly id: string;
    readonly tenantId: string;
    readonly signalKey: string;
    readonly recommendation: string;
    readonly evidenceExperienceIds: readonly string[];
    readonly supportCount: number;
    readonly averageFeedbackScore: number | null;
    readonly status: ProposalStatus;
    readonly approvedBy?: string;
    readonly updatedAt: Date;
}

export interface LearningRepository {
    appendExperience(context: TenantContext, experience: LearningExperience): Promise<void> | void;
    listExperiences(context: TenantContext, filter?: { signalKey?: string; limit?: number }): Promise<LearningExperience[]> | LearningExperience[];
    setFeedback(context: TenantContext, experienceId: string, score: number, note?: string): Promise<boolean> | boolean;
    createProposal(context: TenantContext, proposal: LearningProposal): Promise<LearningProposal> | LearningProposal;
    listProposals(context: TenantContext, status?: ProposalStatus): Promise<LearningProposal[]> | LearningProposal[];
    transitionProposal(context: TenantContext, proposalId: string, status: "approved" | "rejected", approvedBy?: string): Promise<LearningProposal | undefined> | LearningProposal | undefined;
}

export interface LearningApprovalAuthorizer {
    canApprove(context: TenantContext, proposal: LearningProposal): Promise<boolean> | boolean;
}

export interface DirectorRunResult {
    readonly status: "completed" | "approval_required" | "blocked" | "failed";
    readonly requestId: string;
    readonly tenantId: string;
    readonly agentId?: string;
    readonly rationale?: string;
    readonly confidence?: number;
    readonly approvalId?: string;
    readonly result?: unknown;
    readonly reason?: string;
}

import { assertTenantContext, TenantContext } from "../tenant/tenant-context";
import {
    LearningApprovalAuthorizer,
    LearningExperience,
    LearningProposal,
    LearningRepository
} from "./contracts";
import { redactSensitiveText } from "./redaction";

function required(value: string, field: string): string {
    const normalized = value?.trim();
    if (!normalized) throw new Error(`${field.toUpperCase()}_REQUIRED`);
    return normalized;
}

export class LearningEngine {
    constructor(
        private readonly repository: LearningRepository,
        private readonly approvalAuthorizer: LearningApprovalAuthorizer
    ) {}

    async recordOutcome(context: TenantContext, input: Omit<LearningExperience, "tenantId" | "actorId" | "feedbackScore" | "recordedAt">): Promise<LearningExperience> {
        required(context.tenantId, "tenantId");
        required(context.identityId, "identityId");
        const experience: LearningExperience = {
            ...input,
            id: required(input.id, "experienceId"),
            tenantId: context.tenantId,
            actorId: context.identityId,
            agentId: required(input.agentId, "agentId"),
            capability: required(input.capability, "capability"),
            learningSignalKey: input.learningSignalKey ? redactSensitiveText(input.learningSignalKey, 120) : undefined,
            inputSummary: redactSensitiveText(input.inputSummary),
            outputSummary: redactSensitiveText(input.outputSummary),
            feedbackScore: null,
            recordedAt: new Date()
        };
        assertTenantContext(context, experience.tenantId);
        await this.repository.appendExperience(context, experience);
        return experience;
    }

    async submitFeedback(context: TenantContext, experienceId: string, score: number, note?: string): Promise<boolean> {
        assertTenantContext(context, context.tenantId);
        required(context.identityId, "identityId");
        required(experienceId, "experienceId");
        return this.repository.setFeedback(context, experienceId, score, note ? redactSensitiveText(note, 500) : undefined);
    }

    async proposeRepeatedLearning(
        context: TenantContext,
        signalKey: string,
        recommendation: string,
        minimumEvidence = 3
    ): Promise<LearningProposal | undefined> {
        assertTenantContext(context, context.tenantId);
        required(context.identityId, "identityId");
        const normalizedSignal = required(signalKey, "signalKey");
        const normalizedRecommendation = required(recommendation, "recommendation");
        if (!Number.isInteger(minimumEvidence) || minimumEvidence < 3 || minimumEvidence > 100) {
            throw new Error("MINIMUM_EVIDENCE_MUST_BE_BETWEEN_3_AND_100");
        }

        const evidence = await this.repository.listExperiences(context, { signalKey: normalizedSignal, limit: 500 });
        const uniqueEvidence = [...new Map(evidence.map((item) => [item.id, item])).values()];
        if (uniqueEvidence.length < minimumEvidence) return undefined;

        const scored = uniqueEvidence.filter((item) => item.feedbackScore !== null);
        const average = scored.length > 0
            ? scored.reduce((sum, item) => sum + (item.feedbackScore ?? 0), 0) / scored.length
            : null;

        const proposal: LearningProposal = {
            id: `learning-${normalizedSignal}-${Date.now()}`,
            tenantId: context.tenantId,
            signalKey: normalizedSignal,
            recommendation: redactSensitiveText(normalizedRecommendation),
            evidenceExperienceIds: uniqueEvidence.map((item) => item.id),
            supportCount: uniqueEvidence.length,
            averageFeedbackScore: average,
            status: "proposed",
            updatedAt: new Date()
        };
        return this.repository.createProposal(context, proposal);
    }

    async approveProposal(context: TenantContext, proposalId: string): Promise<LearningProposal> {
        required(context.identityId, "identityId");
        const proposals = await this.repository.listProposals(context, "proposed");
        const proposal = proposals.find((item) => item.id === proposalId);
        if (!proposal) throw new Error("LEARNING_PROPOSAL_NOT_FOUND_OR_NOT_PENDING");
        if (!(await this.approvalAuthorizer.canApprove(context, proposal))) {
            throw new Error("LEARNING_APPROVAL_FORBIDDEN");
        }
        const updated = await this.repository.transitionProposal(context, proposalId, "approved", context.identityId);
        if (!updated) throw new Error("LEARNING_PROPOSAL_STATE_CONFLICT");
        return updated;
    }

    async rejectProposal(context: TenantContext, proposalId: string): Promise<LearningProposal> {
        required(context.identityId, "identityId");
        const proposals = await this.repository.listProposals(context, "proposed");
        const proposal = proposals.find((item) => item.id === proposalId);
        if (!proposal) throw new Error("LEARNING_PROPOSAL_NOT_FOUND_OR_NOT_PENDING");
        if (!(await this.approvalAuthorizer.canApprove(context, proposal))) {
            throw new Error("LEARNING_APPROVAL_FORBIDDEN");
        }
        const updated = await this.repository.transitionProposal(context, proposalId, "rejected", context.identityId);
        if (!updated) throw new Error("LEARNING_PROPOSAL_STATE_CONFLICT");
        return updated;
    }

    async listExperiences(context: TenantContext, filter?: { signalKey?: string; limit?: number }): Promise<LearningExperience[]> {
        required(context.identityId, "identityId");
        return this.repository.listExperiences(context, filter);
    }

    async listProposals(context: TenantContext): Promise<LearningProposal[]> {
        required(context.identityId, "identityId");
        return this.repository.listProposals(context);
    }
}

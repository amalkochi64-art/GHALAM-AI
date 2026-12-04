import { assertTenantContext, TenantContext } from "../../tenant/tenant-context";
import { LearningExperience, LearningProposal, LearningRepository, ProposalStatus } from "../contracts";

function assertLearningContext(context: TenantContext): void {
    assertTenantContext(context, context.tenantId);
    if (!context.identityId || !context.identityId.trim()) throw new Error("IDENTITY_ID_REQUIRED");
}

function copyExperience(item: LearningExperience): LearningExperience {
    return { ...item, recordedAt: new Date(item.recordedAt), feedbackScore: item.feedbackScore };
}

function copyProposal(item: LearningProposal): LearningProposal {
    return {
        ...item,
        evidenceExperienceIds: [...item.evidenceExperienceIds],
        updatedAt: new Date(item.updatedAt)
    };
}

/** Volatile adapter for tests/local experiments only. Use PostgresLearningRepository in deployments. */
export class InMemoryLearningRepository implements LearningRepository {
    private readonly experiences = new Map<string, Map<string, LearningExperience>>();
    private readonly proposals = new Map<string, Map<string, LearningProposal>>();

    appendExperience(context: TenantContext, experience: LearningExperience): void {
        assertLearningContext(context);
        assertTenantContext(context, experience.tenantId);
        const tenantItems = this.experiences.get(context.tenantId) ?? new Map<string, LearningExperience>();
        if (tenantItems.has(experience.id)) return;
        tenantItems.set(experience.id, copyExperience(experience));
        this.experiences.set(context.tenantId, tenantItems);
    }

    listExperiences(context: TenantContext, filter: { signalKey?: string; limit?: number } = {}): LearningExperience[] {
        assertLearningContext(context);
        const limit = filter.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("INVALID_EXPERIENCE_LIMIT");
        return [...(this.experiences.get(context.tenantId)?.values() ?? [])]
            .filter((item) => !filter.signalKey || item.learningSignalKey === filter.signalKey)
            .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime())
            .slice(0, limit)
            .map(copyExperience);
    }

    setFeedback(context: TenantContext, experienceId: string, score: number, note?: string): boolean {
        assertLearningContext(context);
        if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error("FEEDBACK_SCORE_OUT_OF_RANGE");
        const item = this.experiences.get(context.tenantId)?.get(experienceId);
        if (!item) return false;
        this.experiences.get(context.tenantId)!.set(experienceId, {
            ...item,
            feedbackScore: score,
            feedbackNote: note?.slice(0, 500)
        });
        return true;
    }

    createProposal(context: TenantContext, proposal: LearningProposal): LearningProposal {
        assertLearningContext(context);
        assertTenantContext(context, proposal.tenantId);
        const tenantItems = this.proposals.get(context.tenantId) ?? new Map<string, LearningProposal>();
        const existing = [...tenantItems.values()].find((item) =>
            item.signalKey === proposal.signalKey && item.status === "proposed"
        );
        if (existing) return copyProposal(existing);
        tenantItems.set(proposal.id, copyProposal(proposal));
        this.proposals.set(context.tenantId, tenantItems);
        return copyProposal(proposal);
    }

    listProposals(context: TenantContext, status?: ProposalStatus): LearningProposal[] {
        assertLearningContext(context);
        return [...(this.proposals.get(context.tenantId)?.values() ?? [])]
            .filter((item) => !status || item.status === status)
            .map(copyProposal);
    }

    transitionProposal(
        context: TenantContext,
        proposalId: string,
        status: "approved" | "rejected",
        approvedBy?: string
    ): LearningProposal | undefined {
        assertLearningContext(context);
        const tenantItems = this.proposals.get(context.tenantId);
        const item = tenantItems?.get(proposalId);
        if (!item || item.status !== "proposed") return undefined;
        const updated: LearningProposal = {
            ...item,
            status,
            approvedBy: status === "approved" ? approvedBy : undefined,
            updatedAt: new Date()
        };
        tenantItems!.set(proposalId, updated);
        return copyProposal(updated);
    }
}

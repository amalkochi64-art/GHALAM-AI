import { assertTenantContext, TenantContext } from "../../tenant/tenant-context";
import {
    LearningExperience,
    LearningProposal,
    LearningRepository,
    ProposalStatus
} from "../contracts";

export interface SqlQueryResult<T> {
    rows: T[];
}

export interface SqlExecutor {
    query<T extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        values?: unknown[]
    ): Promise<SqlQueryResult<T>>;
}

interface ExperienceRow extends Record<string, unknown> {
    id: string;
    tenant_id: string;
    actor_id: string;
    agent_id: string;
    capability: string;
    learning_signal_key: string | null;
    outcome: "succeeded" | "failed";
    feedback_score: number | string | null;
    feedback_note: string | null;
    input_summary: string;
    output_summary: string;
    recorded_at: Date | string;
}

interface ProposalRow extends Record<string, unknown> {
    id: string;
    tenant_id: string;
    signal_key: string;
    recommendation: string;
    evidence_experience_ids: string[] | string;
    support_count: number;
    average_feedback_score: number | string | null;
    status: ProposalStatus;
    approved_by: string | null;
    updated_at: Date | string;
}

function assertLearningContext(context: TenantContext): void {
    assertTenantContext(context, context.tenantId);
    if (!context.identityId || !context.identityId.trim()) throw new Error("IDENTITY_ID_REQUIRED");
}

function asDate(value: Date | string): Date {
    const result = value instanceof Date ? new Date(value) : new Date(value);
    if (Number.isNaN(result.getTime())) throw new Error("DATABASE_RETURNED_INVALID_TIMESTAMP");
    return result;
}

function mapExperience(row: ExperienceRow): LearningExperience {
    return {
        id: row.id,
        tenantId: row.tenant_id,
        actorId: row.actor_id,
        agentId: row.agent_id,
        capability: row.capability,
        learningSignalKey: row.learning_signal_key ?? undefined,
        outcome: row.outcome,
        feedbackScore: row.feedback_score === null ? null : Number(row.feedback_score),
        feedbackNote: row.feedback_note ?? undefined,
        inputSummary: row.input_summary,
        outputSummary: row.output_summary,
        recordedAt: asDate(row.recorded_at)
    };
}

function mapProposal(row: ProposalRow): LearningProposal {
    const evidence = typeof row.evidence_experience_ids === "string"
        ? JSON.parse(row.evidence_experience_ids) as string[]
        : row.evidence_experience_ids;
    return {
        id: row.id,
        tenantId: row.tenant_id,
        signalKey: row.signal_key,
        recommendation: row.recommendation,
        evidenceExperienceIds: Array.isArray(evidence) ? evidence : [],
        supportCount: Number(row.support_count),
        averageFeedbackScore: row.average_feedback_score === null ? null : Number(row.average_feedback_score),
        status: row.status,
        approvedBy: row.approved_by ?? undefined,
        updatedAt: asDate(row.updated_at)
    };
}

/** PostgreSQL adapter. Tables are provisioned by PostgresDatabase migration 6. */
export class PostgresLearningRepository implements LearningRepository {
    constructor(private readonly db: SqlExecutor) {}

    private async ensureTenant(context: TenantContext): Promise<void> {
        await this.db.query(
            "INSERT INTO tenant_registry (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING",
            [context.tenantId]
        );
    }

    async appendExperience(context: TenantContext, experience: LearningExperience): Promise<void> {
        assertLearningContext(context);
        assertTenantContext(context, experience.tenantId);
        await this.ensureTenant(context);
        await this.db.query(
            `INSERT INTO ai_experiences (
                tenant_id, id, actor_id, agent_id, capability, learning_signal_key,
                outcome, feedback_score, feedback_note, input_summary, output_summary, recorded_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT (tenant_id, id) DO NOTHING`,
            [
                context.tenantId, experience.id, context.identityId, experience.agentId,
                experience.capability, experience.learningSignalKey ?? null, experience.outcome,
                experience.feedbackScore, experience.feedbackNote ?? null,
                experience.inputSummary, experience.outputSummary, experience.recordedAt
            ]
        );
    }

    async listExperiences(
        context: TenantContext,
        filter: { signalKey?: string; limit?: number } = {}
    ): Promise<LearningExperience[]> {
        assertLearningContext(context);
        const limit = filter.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("INVALID_EXPERIENCE_LIMIT");
        const result = await this.db.query<ExperienceRow>(
            `SELECT id, tenant_id, actor_id, agent_id, capability, learning_signal_key,
                    outcome, feedback_score, feedback_note, input_summary, output_summary, recorded_at
             FROM ai_experiences
             WHERE tenant_id = $1 AND ($2::text IS NULL OR learning_signal_key = $2)
             ORDER BY recorded_at DESC
             LIMIT $3`,
            [context.tenantId, filter.signalKey ?? null, limit]
        );
        return result.rows.map(mapExperience);
    }

    async setFeedback(context: TenantContext, experienceId: string, score: number, note?: string): Promise<boolean> {
        assertLearningContext(context);
        if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error("FEEDBACK_SCORE_OUT_OF_RANGE");
        const result = await this.db.query(
            `UPDATE ai_experiences
             SET feedback_score = $3, feedback_note = $4
             WHERE tenant_id = $1 AND id = $2
             RETURNING id`,
            [context.tenantId, experienceId, score, note ?? null]
        );
        return result.rows.length === 1;
    }

    async createProposal(context: TenantContext, proposal: LearningProposal): Promise<LearningProposal> {
        assertLearningContext(context);
        assertTenantContext(context, proposal.tenantId);
        await this.ensureTenant(context);
        const result = await this.db.query<ProposalRow>(
            `INSERT INTO ai_learning_proposals (
                tenant_id, id, signal_key, recommendation, evidence_experience_ids,
                support_count, average_feedback_score, status, approved_by, updated_at
             ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,'proposed',NULL,$8)
             ON CONFLICT (tenant_id, signal_key) WHERE status = 'proposed'
             DO UPDATE SET updated_at = ai_learning_proposals.updated_at
             RETURNING id, tenant_id, signal_key, recommendation, evidence_experience_ids,
                       support_count, average_feedback_score, status, approved_by, updated_at`,
            [
                context.tenantId, proposal.id, proposal.signalKey, proposal.recommendation,
                JSON.stringify(proposal.evidenceExperienceIds), proposal.supportCount,
                proposal.averageFeedbackScore, proposal.updatedAt
            ]
        );
        if (result.rows.length !== 1) throw new Error("LEARNING_PROPOSAL_PERSISTENCE_FAILED");
        return mapProposal(result.rows[0]);
    }

    async listProposals(context: TenantContext, status?: ProposalStatus): Promise<LearningProposal[]> {
        assertLearningContext(context);
        const result = await this.db.query<ProposalRow>(
            `SELECT id, tenant_id, signal_key, recommendation, evidence_experience_ids,
                    support_count, average_feedback_score, status, approved_by, updated_at
             FROM ai_learning_proposals
             WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
             ORDER BY updated_at DESC`,
            [context.tenantId, status ?? null]
        );
        return result.rows.map(mapProposal);
    }

    async transitionProposal(
        context: TenantContext,
        proposalId: string,
        status: "approved" | "rejected",
        approvedBy?: string
    ): Promise<LearningProposal | undefined> {
        assertLearningContext(context);
        const result = await this.db.query<ProposalRow>(
            `UPDATE ai_learning_proposals
             SET status = $3, approved_by = $4, updated_at = NOW()
             WHERE tenant_id = $1 AND id = $2 AND status = 'proposed'
             RETURNING id, tenant_id, signal_key, recommendation, evidence_experience_ids,
                       support_count, average_feedback_score, status, approved_by, updated_at`,
            [context.tenantId, proposalId, status, status === "approved" ? approvedBy ?? context.identityId : null]
        );
        return result.rows.length === 1 ? mapProposal(result.rows[0]) : undefined;
    }
}

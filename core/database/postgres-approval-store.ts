import { QueryResultRow } from "pg";
import { ApprovalRequest } from "../admin/approval/approval-request";
import { PostgresDatabase } from "./postgres-database";

interface ApprovalRow extends QueryResultRow {
    payload: ApprovalRequest;
}

export class PostgresApprovalStore {
    constructor(private readonly database: PostgresDatabase) {}

    async create(request: ApprovalRequest): Promise<ApprovalRequest> {
        if (!request.tenantId?.trim() || !request.id?.trim() || !request.action?.trim()) throw new Error("APPROVAL_REQUEST_INVALID");
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, request.tenantId);
            const result = await client.query<ApprovalRow>(
                `INSERT INTO approval_requests (tenant_id, id, action, approved, created_at, payload)
                 VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING payload`,
                [request.tenantId, request.id, request.action, request.approved, request.createdAt, JSON.stringify(request)]
            );
            return this.fromRow(result.rows[0]);
        });
    }

    async approve(tenantId: string, id: string, approvedBy: string): Promise<ApprovalRequest | undefined> {
        this.validateTenant(tenantId);
        if (typeof approvedBy !== "string" || !approvedBy.trim()) throw new Error("APPROVER_ID_REQUIRED");
        if (typeof id !== "string" || !id.trim() || id.length > 128) {
            throw new Error("APPROVAL_ID_INVALID");
        }

        const result = await this.database.query<ApprovalRow>(
            `UPDATE approval_requests SET approved = true, approved_by = $3, approved_at = now(),
             payload = jsonb_set(jsonb_set(jsonb_set(payload, '{approved}', 'true'::jsonb),
             '{approvedBy}', to_jsonb($3::text)), '{approvedAt}', to_jsonb(now()::text))
             WHERE tenant_id = $1 AND id = $2 AND approved = false RETURNING payload`,
            [tenantId, id, approvedBy.trim()]
        );

        const payload = result.rows[0]?.payload;
        if (payload) return this.fromRow({ payload });

        const existing = await this.database.query<ApprovalRow>(
            "SELECT payload FROM approval_requests WHERE tenant_id = $1 AND id = $2",
            [tenantId, id]
        );

        if (existing.rows[0]?.payload?.approved) {
            throw new Error("APPROVAL_ALREADY_APPROVED");
        }

        return undefined;
    }

    async list(tenantId: string): Promise<ApprovalRequest[]> {
        this.validateTenant(tenantId);
        const result = await this.database.query<ApprovalRow>(
            "SELECT payload FROM approval_requests WHERE tenant_id = $1 ORDER BY created_at DESC, id",
            [tenantId]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    private fromRow(row: ApprovalRow): ApprovalRequest {
        return {
            ...row.payload,
            createdAt: new Date(row.payload.createdAt),
            ...(row.payload.approvedAt && { approvedAt: new Date(row.payload.approvedAt) })
        };
    }

    private validateTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
    }
}

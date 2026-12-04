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
            return { ...result.rows[0].payload, createdAt: new Date(result.rows[0].payload.createdAt) };
        });
    }

    async approve(tenantId: string, id: string): Promise<ApprovalRequest | undefined> {
        this.validateTenant(tenantId);
        const result = await this.database.query<ApprovalRow>(
            `UPDATE approval_requests SET approved = true,
             payload = jsonb_set(payload, '{approved}', 'true'::jsonb)
             WHERE tenant_id = $1 AND id = $2 RETURNING payload`,
            [tenantId, id]
        );
        const payload = result.rows[0]?.payload;
        return payload ? { ...payload, createdAt: new Date(payload.createdAt) } : undefined;
    }

    async list(tenantId: string): Promise<ApprovalRequest[]> {
        this.validateTenant(tenantId);
        const result = await this.database.query<ApprovalRow>(
            "SELECT payload FROM approval_requests WHERE tenant_id = $1 ORDER BY created_at DESC, id",
            [tenantId]
        );
        return result.rows.map(({ payload }) => ({ ...payload, createdAt: new Date(payload.createdAt) }));
    }

    private validateTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
    }
}

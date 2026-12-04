import { QueryResultRow } from "pg";
import { SalesLead } from "../sales/pipeline/sales-lead";
import { PostgresDatabase } from "./postgres-database";

interface LeadRow extends QueryResultRow {
    payload: SalesLead;
}

export class PostgresSalesPipeline {
    constructor(private readonly database: PostgresDatabase) {}

    async create(lead: SalesLead): Promise<SalesLead> {
        this.validate(lead.tenantId, lead.id);
        if (!lead.customerId?.trim() || !lead.stage?.trim() || !Number.isFinite(lead.value) || lead.value < 0) {
            throw new Error("SALES_LEAD_INVALID");
        }
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, lead.tenantId);
            const result = await client.query<LeadRow>(
                `INSERT INTO sales_leads (tenant_id, id, customer_id, stage, value, created_at, payload)
                 VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING payload`,
                [lead.tenantId, lead.id, lead.customerId, lead.stage, lead.value, lead.createdAt, JSON.stringify(lead)]
            );
            return { ...result.rows[0].payload, createdAt: new Date(result.rows[0].payload.createdAt) };
        });
    }

    async move(id: string, stage: string, tenantId: string, expectedStage: string): Promise<SalesLead | undefined> {
        this.validate(tenantId, id);
        if (!stage?.trim()) throw new Error("SALES_LEAD_STAGE_INVALID");
        if (!expectedStage?.trim()) throw new Error("SALES_LEAD_EXPECTED_STAGE_REQUIRED");
        const result = await this.database.query<LeadRow>(
            `UPDATE sales_leads SET stage = $3, payload = jsonb_set(payload, '{stage}', to_jsonb($3::text)), updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND stage = $4 RETURNING payload`,
            [tenantId, id, stage, expectedStage]
        );
        const payload = result.rows[0]?.payload;
        if (payload) return { ...payload, createdAt: new Date(payload.createdAt) };

        // A missing row remains a not-found result; an existing row with a changed stage is a race conflict.
        const current = await this.find(id, tenantId);
        if (!current) return undefined;
        throw new Error("SALES_LEAD_STAGE_CONFLICT");
    }

    async find(id: string, tenantId: string): Promise<SalesLead | undefined> {
        this.validate(tenantId, id);
        const result = await this.database.query<LeadRow>(
            "SELECT payload FROM sales_leads WHERE tenant_id = $1 AND id = $2",
            [tenantId, id]
        );
        const payload = result.rows[0]?.payload;
        return payload ? { ...payload, createdAt: new Date(payload.createdAt) } : undefined;
    }

    async list(tenantId: string): Promise<SalesLead[]> {
        this.validate(tenantId, "list");
        const result = await this.database.query<LeadRow>(
            "SELECT payload FROM sales_leads WHERE tenant_id = $1 ORDER BY created_at DESC, id",
            [tenantId]
        );
        return result.rows.map(({ payload }) => ({ ...payload, createdAt: new Date(payload.createdAt) }));
    }

    private validate(tenantId: string, id: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
        if (typeof id !== "string" || !id.trim() || id.length > 128) throw new Error("SALES_LEAD_ID_INVALID");
    }
}

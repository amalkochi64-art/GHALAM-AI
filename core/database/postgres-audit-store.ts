import { QueryResultRow } from "pg";
import { AuditEvent } from "../audit/audit-event";
import { PostgresDatabase } from "./postgres-database";

interface AuditRow extends QueryResultRow {
    id: string;
    tenant_id: string;
    actor_id: string;
    action: string;
    resource_type: string;
    resource_id: string;
    outcome: AuditEvent["outcome"];
    details: AuditEvent["details"];
    created_at: Date;
}

export class PostgresAuditStore {
    constructor(private readonly database: PostgresDatabase) {}

    async append(event: AuditEvent): Promise<AuditEvent> {
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, event.tenantId);
            const result = await client.query<AuditRow>(
                `INSERT INTO audit_events (tenant_id, id, actor_id, action, resource_type, resource_id, outcome, details, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
                 RETURNING id, tenant_id, actor_id, action, resource_type, resource_id, outcome, details, created_at`,
                [event.tenantId, event.id, event.actorId, event.action, event.resourceType, event.resourceId, event.outcome, JSON.stringify(event.details), event.createdAt]
            );
            return this.fromRow(result.rows[0]);
        });
    }

    async list(tenantId: string, limit: number): Promise<AuditEvent[]> {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("AUDIT_LIMIT_INVALID");
        const result = await this.database.query<AuditRow>(
            `SELECT id, tenant_id, actor_id, action, resource_type, resource_id, outcome, details, created_at
             FROM audit_events WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
            [tenantId, limit]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    private fromRow(row: AuditRow): AuditEvent {
        return {
            id: row.id,
            tenantId: row.tenant_id,
            actorId: row.actor_id,
            action: row.action,
            resourceType: row.resource_type,
            resourceId: row.resource_id,
            outcome: row.outcome,
            details: row.details,
            createdAt: new Date(row.created_at)
        };
    }
}

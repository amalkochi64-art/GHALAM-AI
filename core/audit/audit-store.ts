import { AuditEvent } from "./audit-event";
import { PostgresAuditStore } from "../database/postgres-audit-store";
import { getSharedDatabase } from "../database/shared-database";

export class AuditStore {
    private readonly events: AuditEvent[] = [];
    private readonly postgres = process.env.DATABASE_URL
        ? new PostgresAuditStore(getSharedDatabase())
        : undefined;

    async append(event: AuditEvent): Promise<AuditEvent> {
        this.validate(event);
        if (this.postgres) return this.postgres.append(event);
        if (this.events.some(existing => existing.tenantId === event.tenantId && existing.id === event.id)) {
            throw new Error("AUDIT_EVENT_ID_ALREADY_EXISTS");
        }
        const copy = this.copy(event);
        this.events.push(copy);
        return this.copy(copy);
    }

    async list(tenantId: string, limit = 100): Promise<AuditEvent[]> {
        this.validateTenant(tenantId);
        this.validateLimit(limit);
        if (this.postgres) return this.postgres.list(tenantId, limit);
        return this.events
            .filter(event => event.tenantId === tenantId)
            .slice(-limit)
            .reverse()
            .map(event => this.copy(event));
    }

    private validate(event: AuditEvent): void {
        this.validateTenant(event?.tenantId);
        for (const [value, error] of [
            [event.id, "AUDIT_EVENT_ID_REQUIRED"],
            [event.actorId, "AUDIT_ACTOR_REQUIRED"],
            [event.action, "AUDIT_ACTION_REQUIRED"],
            [event.resourceType, "AUDIT_RESOURCE_TYPE_REQUIRED"],
            [event.resourceId, "AUDIT_RESOURCE_ID_REQUIRED"]
        ] as const) {
            if (typeof value !== "string" || !value.trim() || value.length > 256) throw new Error(error);
        }
        if (!["STARTED", "SUCCEEDED", "FAILED"].includes(event.outcome)) throw new Error("AUDIT_OUTCOME_INVALID");
        if (!event.details || typeof event.details !== "object" || Array.isArray(event.details)) throw new Error("AUDIT_DETAILS_INVALID");
        if (JSON.stringify(event.details).length > 16_384) throw new Error("AUDIT_DETAILS_TOO_LARGE");
        if (!(event.createdAt instanceof Date) || !Number.isFinite(event.createdAt.getTime())) throw new Error("AUDIT_TIMESTAMP_INVALID");
    }

    private validateTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
    }

    private validateLimit(limit: number): void {
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("AUDIT_LIMIT_INVALID");
    }

    private copy(event: AuditEvent): AuditEvent {
        return { ...event, details: { ...event.details }, createdAt: new Date(event.createdAt) };
    }
}

export const sharedAuditStore = new AuditStore();

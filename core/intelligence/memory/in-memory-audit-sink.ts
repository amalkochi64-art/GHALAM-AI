import { assertTenantContext, TenantContext } from "../../tenant/tenant-context";
import { IntelligenceAuditEvent, IntelligenceAuditSink } from "../contracts";

/** Volatile adapter for tests/local experiments only. */
export class InMemoryIntelligenceAuditSink implements IntelligenceAuditSink {
    private readonly events = new Map<string, IntelligenceAuditEvent[]>();

    append(context: TenantContext, event: IntelligenceAuditEvent): void {
        assertTenantContext(context, event.tenantId);
        const tenantEvents = this.events.get(context.tenantId) ?? [];
        tenantEvents.push({ ...event, occurredAt: new Date(event.occurredAt) });
        this.events.set(context.tenantId, tenantEvents);
    }

    list(context: TenantContext): IntelligenceAuditEvent[] {
        assertTenantContext(context, context.tenantId);
        return (this.events.get(context.tenantId) ?? []).map((event) => ({
            ...event,
            occurredAt: new Date(event.occurredAt)
        }));
    }
}

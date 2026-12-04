import { AuditEvent } from "../audit/audit-event";
import { PostgresAuditStore } from "./postgres-audit-store";
import { PostgresDatabase } from "./postgres-database";

const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
const event: AuditEvent = {
    id: "event-1",
    tenantId: "tenant-a",
    actorId: "user-a",
    action: "ai.process",
    resourceType: "ai_request",
    resourceId: "request-1",
    outcome: "STARTED",
    details: { intent: "CREATE_OFFER" },
    createdAt: new Date()
};
const fakeDatabase = {
    transaction: async <T>(operation: (client: any) => Promise<T>) => operation({
        query: async (sql: string, values: unknown[]) => {
            calls.push({ sql, values });
            return { rows: [{
                id: event.id,
                tenant_id: event.tenantId,
                actor_id: event.actorId,
                action: event.action,
                resource_type: event.resourceType,
                resource_id: event.resourceId,
                outcome: event.outcome,
                details: event.details,
                created_at: event.createdAt
            }], rowCount: 1 };
        }
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("TENANT_ID_INVALID");
    },
    query: async (sql: string, values: readonly unknown[] = []) => {
        calls.push({ sql, values });
        return { rows: [{
            id: event.id,
            tenant_id: event.tenantId,
            actor_id: event.actorId,
            action: event.action,
            resource_type: event.resourceType,
            resource_id: event.resourceId,
            outcome: event.outcome,
            details: event.details,
            created_at: event.createdAt
        }], rowCount: 1 };
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    const store = new PostgresAuditStore(fakeDatabase);
    const saved = await store.append(event);
    const listed = await store.list("tenant-a", 25);
    if (saved.tenantId !== "tenant-a" || listed[0]?.actorId !== "user-a") throw new Error("Audit event identity fields were not preserved");
    const insert = calls.find(call => call.sql.includes("INSERT INTO audit_events"));
    const list = calls.find(call => call.sql.includes("FROM audit_events"));
    if (!insert || insert.values[0] !== "tenant-a" || !list || list.values[0] !== "tenant-a" || list.values[1] !== 25 || !list.sql.includes("tenant_id = $1")) {
        throw new Error("Audit persistence is missing tenant-scoped insert or list filtering");
    }
    console.log("POSTGRES AUDIT STORE TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

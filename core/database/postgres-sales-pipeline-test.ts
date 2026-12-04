import { PostgresSalesPipeline } from "./postgres-sales-pipeline";
import { PostgresDatabase } from "./postgres-database";
import { SalesLead } from "../sales/pipeline/sales-lead";

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error("FAIL: " + message);
}

async function run(): Promise<void> {
    const tenantId = "tenant-cas-test";
    const leadId = "lead-cas-test";
    let stored: SalesLead | undefined = {
        tenantId,
        id: leadId,
        customerId: "customer-cas-test",
        stage: "new",
        value: 100,
        createdAt: new Date("2026-01-01T00:00:00.000Z")
    };
    const calls: Array<{ sql: string; values: readonly unknown[] }> = [];

    const fakeDatabase = {
        query: async (sql: string, values: readonly unknown[] = []) => {
            calls.push({ sql, values });
            if (sql.includes("UPDATE sales_leads")) {
                const [tenant, id, nextStage, expectedStage] = values;
                const current = stored;
                if (current && tenant === current.tenantId && id === current.id && expectedStage === current.stage) {
                    const updated: SalesLead = { ...current, stage: String(nextStage) };
                    stored = updated;
                    return { rows: [{ payload: { ...updated } }], rowCount: 1 };
                }
                return { rows: [], rowCount: 0 };
            }
            if (sql.includes("SELECT payload FROM sales_leads")) {
                const current = stored;
                if (current && values[0] === current.tenantId && values[1] === current.id) {
                    return { rows: [{ payload: { ...current } }], rowCount: 1 };
                }
                return { rows: [], rowCount: 0 };
            }
            throw new Error("UNEXPECTED_SQL");
        }
    } as unknown as PostgresDatabase;

    const pipeline = new PostgresSalesPipeline(fakeDatabase);
    const outcomes = await Promise.allSettled([
        pipeline.move(leadId, "qualified", tenantId, "new"),
        pipeline.move(leadId, "lost", tenantId, "new")
    ]);
    const successes = outcomes.filter(item => item.status === "fulfilled" && item.value !== undefined);
    const conflicts = outcomes.filter(item => item.status === "rejected" && item.reason instanceof Error && item.reason.message === "SALES_LEAD_STAGE_CONFLICT");

    assert(successes.length === 1, "Exactly one concurrent PostgreSQL stage update succeeds");
    assert(conflicts.length === 1, "Stale concurrent PostgreSQL stage update returns a conflict");
    assert(stored?.stage === "qualified" || stored?.stage === "lost", "Persisted stage is one of the valid competing outcomes");

    const updateCall = calls.find(call => call.sql.includes("UPDATE sales_leads"));
    assert(!!updateCall, "A tenant-scoped UPDATE statement was executed");
    assert(/WHERE\s+tenant_id\s*=\s*\$1\s+AND\s+id\s*=\s*\$2\s+AND\s+stage\s*=\s*\$4/i.test(updateCall!.sql),
        "UPDATE predicate includes tenant, lead ID, and expected current stage");
    assert(updateCall!.values.length === 4 && updateCall!.values[0] === tenantId && updateCall!.values[1] === leadId && updateCall!.values[3] === "new",
        "Compare-and-set values are parameterized and tenant-scoped");

    stored = undefined;
    const missing = await pipeline.move(leadId, "qualified", tenantId, "new");
    assert(missing === undefined, "A genuinely missing lead remains a not-found result");

    console.log("POSTGRES SALES PIPELINE CONCURRENCY TEST: PASS");
}

run().catch(error => {
    console.error("POSTGRES SALES PIPELINE CONCURRENCY TEST: FAIL");
    console.error(error instanceof Error ? error.message : "UNKNOWN_ERROR");
    process.exitCode = 1;
});
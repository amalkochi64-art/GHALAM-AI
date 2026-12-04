import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PostgresDatabase } from "./postgres-database";
import { PostgresSalesPipeline } from "./postgres-sales-pipeline";

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL_REQUIRED_FOR_P2_LIVE_TEST");
    }

    const databaseA = PostgresDatabase.fromEnvironment();
    const databaseB = PostgresDatabase.fromEnvironment();

    const tenantId = `p2-live-race-${randomUUID()}`;
    const rollbackTenantId = `p2-live-rollback-${randomUUID()}`;
    const leadId = `p2-live-lead-${randomUUID()}`;
    const testTenants = [tenantId, rollbackTenantId];

    let testPassed = false;

    try {
        if (!(await databaseA.isHealthy()) || !(await databaseB.isHealthy())) {
            throw new Error("POSTGRES_POOL_HEALTH_CHECK_FAILED");
        }

        const identity = await databaseA.query<{
            database_name: string;
            database_user: string;
            postgres_version: string;
        }>(
            `SELECT current_database() AS database_name,
                    current_user AS database_user,
                    current_setting('server_version') AS postgres_version`
        );

        const dbIdentity = identity.rows[0];
        if (!dbIdentity || dbIdentity.database_name !== "ghalam") {
            throw new Error("UNEXPECTED_POSTGRES_DATABASE");
        }

        console.log("DATABASE:", dbIdentity.database_name);
        console.log("DATABASE_USER:", dbIdentity.database_user);
        console.log("POSTGRES_VERSION:", dbIdentity.postgres_version);

        const migrations = await databaseA.query<{ version: number }>(
            "SELECT version FROM public.schema_migrations ORDER BY version"
        );

        const applied = new Set(migrations.rows.map(row => Number(row.version)));
        for (const version of [1, 2, 3, 4, 5]) {
            if (!applied.has(version)) {
                throw new Error(`REQUIRED_MIGRATION_${version}_MISSING`);
            }
        }

        const collision = await databaseA.query<{ tenant_id: string }>(
            "SELECT tenant_id FROM public.tenant_registry WHERE tenant_id = ANY($1::text[])",
            [testTenants]
        );

        if (collision.rows.length !== 0) {
            throw new Error("P2_TEST_TENANT_ID_COLLISION");
        }

        // Two different PostgresDatabase instances must use two backend sessions.
        const [sessionA, sessionB] = await Promise.all([
            databaseA.query<{ pid: number }>("SELECT pg_backend_pid() AS pid"),
            databaseB.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
        ]);

        const pidA = Number(sessionA.rows[0]?.pid);
        const pidB = Number(sessionB.rows[0]?.pid);

        if (!pidA || !pidB || pidA === pidB) {
            throw new Error("INDEPENDENT_POSTGRES_SESSIONS_NOT_CONFIRMED");
        }

        console.log("POSTGRES_BACKEND_A:", pidA);
        console.log("POSTGRES_BACKEND_B:", pidB);
        console.log("INDEPENDENT_CONNECTIONS: PASS");

        // Test rollback on a real database transaction.
        const rollbackMarker = "P2_FORCE_ROLLBACK";

        try {
            await databaseA.transaction(async client => {
                await databaseA.ensureTenant(client, rollbackTenantId);
                throw new Error(rollbackMarker);
            });
        } catch (error) {
            if (!(error instanceof Error) || error.message !== rollbackMarker) {
                throw error;
            }
        }

        const rollbackCheck = await databaseB.query<{ tenant_id: string }>(
            "SELECT tenant_id FROM public.tenant_registry WHERE tenant_id = $1",
            [rollbackTenantId]
        );

        if (rollbackCheck.rows.length !== 0) {
            throw new Error("REAL_POSTGRES_ROLLBACK_FAILED");
        }

        console.log("REAL_POSTGRES_ROLLBACK: PASS");

        // Create one isolated lead and verify commit visibility through pool B.
        const pipelineA = new PostgresSalesPipeline(databaseA);
        const pipelineB = new PostgresSalesPipeline(databaseB);

        await pipelineA.create({
            tenantId,
            id: leadId,
            customerId: "p2-live-test-customer",
            stage: "new",
            value: 1000,
            createdAt: new Date()
        });

        const visibleFromB = await pipelineB.find(leadId, tenantId);

        if (!visibleFromB || visibleFromB.stage !== "new") {
            throw new Error("COMMITTED_WRITE_NOT_VISIBLE_FROM_SECOND_CONNECTION");
        }

        console.log("COMMIT_VISIBILITY_ACROSS_CONNECTIONS: PASS");

        // Real compare-and-set race against the same PostgreSQL row.
        const raceResults = await Promise.allSettled([
            pipelineA.move(leadId, "qualified", tenantId, "new"),
            pipelineB.move(leadId, "contacted", tenantId, "new")
        ]);

        const winners = raceResults.filter(
            result => result.status === "fulfilled"
        );

        const conflicts = raceResults.filter(
            result =>
                result.status === "rejected" &&
                result.reason instanceof Error &&
                result.reason.message === "SALES_LEAD_STAGE_CONFLICT"
        );

        if (winners.length !== 1 || conflicts.length !== 1) {
            console.error("RACE_RESULTS:", raceResults);
            throw new Error("POSTGRES_COMPARE_AND_SET_RACE_EXPECTED_ONE_WINNER_ONE_CONFLICT");
        }

        const finalLead = await pipelineB.find(leadId, tenantId);

        if (
            !finalLead ||
            !["qualified", "contacted"].includes(finalLead.stage)
        ) {
            throw new Error("FINAL_LEAD_STAGE_INVALID_AFTER_RACE");
        }

        const rowCount = await databaseB.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM public.sales_leads WHERE tenant_id = $1 AND id = $2",
            [tenantId, leadId]
        );

        if (Number(rowCount.rows[0]?.count) !== 1) {
            throw new Error("P2_RACE_TEST_LEAD_ROW_COUNT_INVALID");
        }

        console.log("RACE_WINNERS:", winners.length);
        console.log("RACE_CONFLICTS:", conflicts.length);
        console.log("FINAL_STAGE:", finalLead.stage);
        console.log("REAL_POSTGRES_COMPARE_AND_SET: PASS");

        testPassed = true;
    } finally {
        // Delete only the two UUID-scoped test tenants created by this test.
        try {
            await databaseA.transaction(async client => {
                await client.query(
                    "DELETE FROM public.tenant_registry WHERE tenant_id = ANY($1::text[])",
                    [testTenants]
                );
            });

            const remaining = await databaseB.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM public.tenant_registry WHERE tenant_id = ANY($1::text[])",
                [testTenants]
            );

            if (Number(remaining.rows[0]?.count) !== 0) {
                throw new Error("P2_TEST_CLEANUP_VERIFICATION_FAILED");
            }

            console.log("TEST_TENANT_CLEANUP: PASS");
        } catch (error) {
            console.error(
                "P2_TEST_CLEANUP_FAILED:",
                error instanceof Error ? error.message : "UNKNOWN_ERROR"
            );
            process.exitCode = 1;
        }

        for (const database of [databaseB, databaseA]) {
            try {
                await database.close();
            } catch {
                console.error("POSTGRES_POOL_CLOSE_FAILED");
                process.exitCode = 1;
            }
        }
    }

    if (testPassed && process.exitCode !== 1) {
        console.log("P2.0 REAL POSTGRES LIVE TEST: PASS");
    }
}

void run().catch(error => {
    console.error(
        "P2.0 REAL POSTGRES LIVE TEST: FAIL",
        error instanceof Error ? error.message : "UNKNOWN_ERROR"
    );
    process.exitCode = 1;
});

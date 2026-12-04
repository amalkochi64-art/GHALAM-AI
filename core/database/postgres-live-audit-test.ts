import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PostgresDatabase } from "./postgres-database";
import { PostgresAuditStore } from "./postgres-audit-store";
import { AuditStore } from "../audit/audit-store";
import { getSharedDatabase, closeSharedDatabase } from "./shared-database";
import type { AuditEvent } from "../audit/audit-event";

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL_REQUIRED_FOR_P2_AUDIT_TEST");
    }

    const databaseA = getSharedDatabase();
    const databaseB = PostgresDatabase.fromEnvironment();

    const suffix = randomUUID();
    const tenantCommit = `p2-audit-commit-${suffix}`;
    const tenantRollback = `p2-audit-rollback-${suffix}`;
    const customerCommit = `p2-audit-customer-${suffix}`;
    const customerRollback = `p2-audit-customer-${suffix}`;

    const testTenants = [tenantCommit, tenantRollback];

    const auditA = new AuditStore();
    const auditB = new PostgresAuditStore(databaseB);

    let testPassed = false;

    function makeEvent(
        tenantId: string,
        id: string,
        action: string,
        outcome: AuditEvent["outcome"]
    ): AuditEvent {
        return {
            id,
            tenantId,
            actorId: "p2-audit-test-actor",
            action,
            resourceType: "p2_test",
            resourceId: id,
            outcome,
            details: {
                testRun: suffix,
                source: "P2.0_LIVE_AUDIT_TEST"
            },
            createdAt: new Date()
        };
    }

    try {
        // Confirm both database connections.
        if (!(await databaseA.isHealthy()) || !(await databaseB.isHealthy())) {
            throw new Error("POSTGRES_HEALTH_CHECK_FAILED");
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

        const db = identity.rows[0];

        if (!db || db.database_name !== "ghalam") {
            throw new Error("UNEXPECTED_DATABASE_IDENTITY");
        }

        console.log("DATABASE:", db.database_name);
        console.log("DATABASE_USER:", db.database_user);
        console.log("POSTGRES_VERSION:", db.postgres_version);

        const schema = await databaseA.query<{ audit_table: string | null }>(
            "SELECT to_regclass('public.audit_events')::text AS audit_table"
        );

        if (!schema.rows[0]?.audit_table) {
            throw new Error("AUDIT_EVENTS_TABLE_NOT_FOUND");
        }

        // Ensure test IDs are not already present.
        const collision = await databaseA.query<{ tenant_id: string }>(
            "SELECT tenant_id FROM public.tenant_registry WHERE tenant_id = ANY($1::text[])",
            [testTenants]
        );

        if (collision.rows.length !== 0) {
            throw new Error("AUDIT_TEST_TENANT_COLLISION");
        }

        // 1. STARTED event: append via AuditStore, read via independent connection.
        const started = makeEvent(
            tenantCommit,
            `p2-audit-started-${suffix}`,
            "p2.audit.test",
            "STARTED"
        );

        await auditA.append(started);

        const startedRows = await auditB.list(tenantCommit, 50);
        const startedFound = startedRows.find(event => event.id === started.id);

        if (
            !startedFound ||
            startedFound.outcome !== "STARTED" ||
            startedFound.actorId !== started.actorId
        ) {
            throw new Error("AUDIT_STARTED_NOT_PERSISTED_OR_VISIBLE");
        }

        console.log("AUDIT_STARTED_PERSISTENCE: PASS");

        // 2. Commit: business row and success audit must commit together.
        const succeeded = makeEvent(
            tenantCommit,
            `p2-audit-success-${suffix}`,
            "p2.audit.business.success",
            "SUCCEEDED"
        );

        await databaseA.transaction(async client => {
            await client.query(
                `INSERT INTO customers (tenant_id, id, payload, created_at)
                 VALUES ($1, $2, $3::jsonb, now())`,
                [
                    tenantCommit,
                    customerCommit,
                    JSON.stringify({
                        tenantId: tenantCommit,
                        id: customerCommit,
                        name: "P2 audit integration test"
                    })
                ]
            );

            // AuditStore uses the same shared database instance.
            // Nested transaction must reuse the active client.
            await auditA.append(succeeded);
        });

        const committedAudit = await auditB.list(tenantCommit, 50);

        const successFound = committedAudit.find(
            event => event.id === succeeded.id
        );

        const committedCustomer = await databaseB.query<{ id: string }>(
            "SELECT id FROM public.customers WHERE tenant_id = $1 AND id = $2",
            [tenantCommit, customerCommit]
        );

        if (!successFound || committedCustomer.rows.length !== 1) {
            throw new Error("AUDIT_AND_BUSINESS_COMMIT_NOT_ATOMIC");
        }

        console.log("AUDIT_AND_BUSINESS_COMMIT: PASS");

        // 3. Rollback: business row and nested audit event must both disappear.
        const failedEvent = makeEvent(
            tenantRollback,
            `p2-audit-rollback-${suffix}`,
            "p2.audit.business.rollback",
            "SUCCEEDED"
        );

        const rollbackMarker = "P2_AUDIT_FORCE_ROLLBACK";
        let rollbackObserved = false;
        let rollbackCaughtMessage: string | null = null;

        try {
            await databaseA.transaction(async client => {
                await databaseA.ensureTenant(client, tenantRollback);

                await client.query(
                    `INSERT INTO customers (tenant_id, id, payload, created_at)
                     VALUES ($1, $2, $3::jsonb, now())`,
                    [
                        tenantRollback,
                        customerRollback,
                        JSON.stringify({
                            tenantId: tenantRollback,
                            id: customerRollback,
                            name: "P2 rollback test"
                        })
                    ]
                );

                await auditA.append(failedEvent);

                throw new Error(rollbackMarker);
            });
        } catch (error) {
            if (error instanceof Error) {
                rollbackCaughtMessage = error.message;
                console.error("ROLLBACK_CAUGHT_ERROR_NAME:", error.name);
                console.error("ROLLBACK_CAUGHT_ERROR_MESSAGE:", error.message);
                if (error.stack) {
                    console.error("ROLLBACK_CAUGHT_ERROR_STACK:");
                    console.error(error.stack);
                }
            } else {
                console.error("ROLLBACK_CAUGHT_NON_ERROR_VALUE:", String(error));
            }

            rollbackObserved = rollbackCaughtMessage === rollbackMarker;
        }

        if (!rollbackObserved) {
            if (rollbackCaughtMessage === null) {
                throw new Error("ROLLBACK_TRANSACTION_RESOLVED_WITHOUT_THROW");
            }

            throw new Error(
                `ROLLBACK_FAILED_BEFORE_EXPECTED_MARKER:${rollbackCaughtMessage}`
            );
        }

        const rollbackAudit = await auditB.list(tenantRollback, 50);

        const rollbackCustomer = await databaseB.query<{ id: string }>(
            "SELECT id FROM public.customers WHERE tenant_id = $1 AND id = $2",
            [tenantRollback, customerRollback]
        );

        const rollbackTenant = await databaseB.query<{ tenant_id: string }>(
            "SELECT tenant_id FROM public.tenant_registry WHERE tenant_id = $1",
            [tenantRollback]
        );

        if (
            rollbackAudit.some(event => event.id === failedEvent.id) ||
            rollbackCustomer.rows.length !== 0 ||
            rollbackTenant.rows.length !== 0
        ) {
            throw new Error("AUDIT_AND_BUSINESS_ROLLBACK_NOT_ATOMIC");
        }

        console.log("AUDIT_AND_BUSINESS_ROLLBACK: PASS");

        // 4. Tenant isolation.
        const otherTenantEvents = await auditB.list(
            `p2-audit-other-${suffix}`,
            50
        );

        if (otherTenantEvents.length !== 0) {
            throw new Error("AUDIT_TENANT_ISOLATION_FAILED");
        }

        console.log("AUDIT_TENANT_ISOLATION: PASS");

        testPassed = true;
    } finally {
        // Delete only UUID-scoped tenants created by this test.
        try {
            await databaseA.transaction(async client => {
                await client.query(
                    "DELETE FROM public.tenant_registry WHERE tenant_id = ANY($1::text[])",
                    [testTenants]
                );
            });

            const remaining = await databaseB.query<{ count: string }>(
                `SELECT count(*)::text AS count
                 FROM public.tenant_registry
                 WHERE tenant_id = ANY($1::text[])`,
                [testTenants]
            );

            const remainingAudit = await databaseB.query<{ count: string }>(
                `SELECT count(*)::text AS count
                 FROM public.audit_events
                 WHERE tenant_id = ANY($1::text[])`,
                [testTenants]
            );

            if (
                Number(remaining.rows[0]?.count) !== 0 ||
                Number(remainingAudit.rows[0]?.count) !== 0
            ) {
                throw new Error("AUDIT_TEST_CLEANUP_VERIFICATION_FAILED");
            }

            console.log("AUDIT_TEST_CLEANUP: PASS");
        } catch (error) {
            console.error(
                "AUDIT_TEST_CLEANUP_FAILED:",
                error instanceof Error ? error.message : "UNKNOWN_ERROR"
            );
            process.exitCode = 1;
        }

        try {
            await databaseB.close();
        } catch {
            console.error("SECOND_POSTGRES_POOL_CLOSE_FAILED");
            process.exitCode = 1;
        }

        try {
            await closeSharedDatabase();
        } catch {
            console.error("SHARED_POSTGRES_POOL_CLOSE_FAILED");
            process.exitCode = 1;
        }
    }

    if (testPassed && process.exitCode !== 1) {
        console.log("P2.0 REAL POSTGRES AUDIT TEST: PASS");
    }
}

void run().catch(error => {
    console.error(
        "P2.0 REAL POSTGRES AUDIT TEST: FAIL",
        error instanceof Error ? error.message : "UNKNOWN_ERROR"
    );
    process.exitCode = 1;
});

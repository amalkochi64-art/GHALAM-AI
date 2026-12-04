import "dotenv/config";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PostgresDatabase } from "./postgres-database";
import { OfflineDurableStore } from "./offline-persistence";
import { syncOfflineCommandsToPostgres } from "./offline-sync-worker";

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED_FOR_OFFLINE_SYNC_TEST");
    const database = PostgresDatabase.fromEnvironment();
    const directory = mkdtempSync(join(tmpdir(), "ghalam-offline-sync-"));
    const store = new OfflineDurableStore(join(directory, "offline.sqlite"));
    const tenantId = `offline-sync-${randomUUID()}`;
    const actorId = `offline-sync-actor-${randomUUID()}`;
    const idempotencyKey = `offline-sync-${randomUUID()}`;
    let migrated = false;

    try {
        await database.migrate();
        migrated = true;
        const versions = await database.query<{ version: number }>("SELECT version FROM schema_migrations ORDER BY version");
        assert.ok(versions.rows.some(row => Number(row.version) === 9), "OFFLINE_SYNC_MIGRATION_9_MISSING");

        const queued = store.enqueue({
            tenantId,
            actorId,
            actorRoles: ["admin"],
            method: "POST",
            route: "/api/sales/orders",
            idempotencyKey,
            body: { customerId: "offline-customer", items: [{ productId: "offline-product", quantity: 2 }] }
        });
        assert.equal(queued.status, "pending_sync");

        const firstSync = await syncOfflineCommandsToPostgres(database, store, 10);
        assert.equal(firstSync.synced, 1);
        assert.equal(store.countPending(), 0);
        assert.equal(store.countSyncedPendingReview(), 1);

        const persisted = await database.query<{
            command_id: string;
            actor_id: string;
            status: string;
            payload_hash: string;
            payload: Record<string, unknown>;
        }>(`
            SELECT command_id, actor_id, status, payload_hash, payload
            FROM offline_sync_inbox WHERE tenant_id = $1 AND command_id = $2
        `, [tenantId, queued.commandId]);
        assert.equal(persisted.rowCount, 1);
        assert.equal(persisted.rows[0].actor_id, actorId);
        assert.equal(persisted.rows[0].status, "pending_review");
        assert.equal((persisted.rows[0].payload as { customerId: string }).customerId, "offline-customer");

        const secondSync = await syncOfflineCommandsToPostgres(database, store, 10);
        assert.equal(secondSync.synced, 0);
        assert.equal(persisted.rows[0].command_id, queued.commandId);

        console.log("POSTGRES OFFLINE AUTO-SYNC INTEGRATION TEST: PASS");
    } finally {
        try {
            if (migrated) {
                await database.transaction(async client => {
                    await client.query("DELETE FROM offline_sync_inbox WHERE tenant_id = $1", [tenantId]);
                    await client.query("DELETE FROM tenant_registry WHERE tenant_id = $1", [tenantId]);
                });
            }
        } finally {
            store.close();
            rmSync(directory, { recursive: true, force: true });
            await database.close();
        }
    }
}

void run().catch(error => {
    console.error("POSTGRES OFFLINE AUTO-SYNC INTEGRATION TEST: FAIL");
    console.error(error);
    process.exitCode = 1;
});

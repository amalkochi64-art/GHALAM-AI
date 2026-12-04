import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OfflineDurableStore } from "./offline-persistence";
import { syncOfflineCommandsToPostgres } from "./offline-sync-worker";
import { PostgresDatabase } from "./postgres-database";

interface InboxRow {
    tenant_id: string;
    command_id: string;
    actor_id: string;
    actor_roles: string;
    http_method: string;
    route: string;
    idempotency_key: string;
    payload: string;
    payload_hash: string;
    captured_at: string;
}

async function run(): Promise<void> {
    const directory = mkdtempSync(join(tmpdir(), "ghalam-offline-sync-worker-"));
    const store = new OfflineDurableStore(join(directory, "offline.sqlite"));
    const inbox = new Map<string, InboxRow>();
    let migrations = 0;
    const database = {
        isHealthy: async () => true,
        migrate: async () => { migrations += 1; },
        ensureTenant: async () => undefined,
        transaction: async <T>(operation: (client: unknown) => Promise<T>): Promise<T> => {
            const client = {
                query: async (sql: string, values: unknown[] = []) => {
                    if (sql.includes("INSERT INTO offline_sync_inbox")) {
                        const row: InboxRow = {
                            tenant_id: String(values[0]), command_id: String(values[1]), actor_id: String(values[2]),
                            actor_roles: String(values[3]), http_method: String(values[4]), route: String(values[5]),
                            idempotency_key: String(values[6]), payload: String(values[7]), payload_hash: String(values[8]),
                            captured_at: String(values[9])
                        };
                        const existing = [...inbox.values()].find(item => item.tenant_id === row.tenant_id &&
                            (item.command_id === row.command_id || item.idempotency_key === row.idempotency_key));
                        if (!existing) inbox.set(`${row.tenant_id}:${row.command_id}`, row);
                        return { rows: [], rowCount: existing ? 0 : 1 };
                    }
                    if (sql.includes("SELECT command_id, payload_hash")) {
                        const found = [...inbox.values()].find(item => item.tenant_id === String(values[0]) &&
                            (item.command_id === String(values[1]) || item.idempotency_key === String(values[2])));
                        return { rows: found ? [{ command_id: found.command_id, payload_hash: found.payload_hash }] : [], rowCount: found ? 1 : 0 };
                    }
                    throw new Error("UNEXPECTED_FAKE_SQL");
                }
            };
            return operation(client);
        }
    } as unknown as PostgresDatabase;

    try {
        const queued = store.enqueue({
            tenantId: "tenant-sync-test",
            actorId: "actor-sync-test",
            actorRoles: ["admin"],
            method: "POST",
            route: "/api/purchases/orders",
            idempotencyKey: "purchase-sync-test-001",
            body: { supplierId: "supplier-1", items: [{ productId: "desk-1", quantity: 4 }] }
        });
        const first = await syncOfflineCommandsToPostgres(database, store, 10);
        assert.equal(first.synced, 1);
        assert.equal(first.pending, 0);
        assert.equal(store.countSyncedPendingReview(), 1);
        assert.equal(inbox.size, 1);

        const second = await syncOfflineCommandsToPostgres(database, store, 10);
        assert.equal(second.scanned, 0);
        assert.equal(inbox.size, 1);

        // A remote idempotency collision with a different payload must not be acknowledged as synced.
        const conflictTenant = "tenant-sync-conflict";
        inbox.set(`${conflictTenant}:remote-command`, {
            tenant_id: conflictTenant, command_id: "remote-command", actor_id: "other-actor", actor_roles: "[]",
            http_method: "POST", route: "/api/purchases/orders", idempotency_key: "same-key-conflict",
            payload: "{}", payload_hash: "0".repeat(64), captured_at: new Date().toISOString()
        });
        const conflict = store.enqueue({
            tenantId: conflictTenant, actorId: "actor-sync-test", actorRoles: ["admin"], method: "POST",
            route: "/api/purchases/orders", idempotencyKey: "same-key-conflict", body: { supplierId: "different" }
        });
        const third = await syncOfflineCommandsToPostgres(database, store, 10);
        assert.equal(third.conflicts, 1);
        const conflictStatus = store.listForActor(conflictTenant, "actor-sync-test", false);
        assert.equal(conflictStatus[0]?.commandId, conflict.commandId);
        assert.equal(conflictStatus[0]?.status, "conflict");
        assert.ok(migrations >= 1);
        assert.ok(queued.commandId);
        console.log("OFFLINE AUTO-SYNC WORKER TEST: PASS");
    } finally {
        store.close();
        rmSync(directory, { recursive: true, force: true });
    }
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OfflineDurableStore } from "./offline-persistence";

function run(): void {
    const directory = mkdtempSync(join(tmpdir(), "ghalam-offline-persistence-"));
    const databasePath = join(directory, "offline.sqlite");
    const input = {
        tenantId: "offline-test-tenant-a",
        actorId: "offline-test-user-a",
        actorRoles: ["admin"],
        method: "POST" as const,
        route: "/api/sales/orders",
        idempotencyKey: "offline-test-order-0001",
        body: { customerId: "customer-001", items: [{ productId: "desk-001", quantity: 1 }] }
    };

    let store = new OfflineDurableStore(databasePath);
    try {
        const first = store.enqueue(input);
        assert.equal(first.duplicate, false);
        assert.equal(first.status, "pending_sync");
        assert.equal(store.countPending(), 1);

        const duplicate = store.enqueue(input);
        assert.equal(duplicate.duplicate, true);
        assert.equal(duplicate.commandId, first.commandId);
        assert.equal(store.countPending(), 1);

        assert.throws(() => store.enqueue({
            ...input,
            body: { customerId: "customer-002", items: [{ productId: "desk-001", quantity: 1 }] }
        }), /IDEMPOTENCY_KEY_REUSED/);

        const tenantB = store.enqueue({
            ...input,
            tenantId: "offline-test-tenant-b",
            idempotencyKey: "offline-test-order-0002"
        });
        assert.notEqual(tenantB.commandId, first.commandId);
        assert.equal(store.listForActor(input.tenantId, input.actorId, false).length, 1);
        assert.equal(store.listForActor(input.tenantId, "another-user", false).length, 0);
        assert.equal(store.listForActor(input.tenantId, "another-user", true).length, 1);
        assert.equal(store.healthCheck(), true);
    } finally {
        store.close();
    }

    // A separate OS process opening the same file must recover durable commands.
    const child = spawnSync(process.execPath, ["-e", `
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.argv[1]);
        const result = db.prepare("SELECT COUNT(*) AS count FROM offline_commands WHERE status = 'pending_sync'").get();
        db.close();
        if (Number(result && result.count) !== 2) process.exit(17);
        process.stdout.write(String(result.count));
    `, databasePath], { encoding: "utf8" });
    assert.equal(child.status, 0, `OFFLINE_DATA_NOT_RECOVERED_IN_NEW_PROCESS: ${child.stderr || child.stdout}`);
    assert.equal(child.stdout, "2");

    store = new OfflineDurableStore(databasePath);
    try {
        const pending = store.listPending(10);
        assert.equal(pending.length, 2);
        assert.equal(pending.some(command => command.commandId === ""), false);
        const original = pending.find(command => command.idempotencyKey === input.idempotencyKey);
        assert.ok(original);
        assert.equal(original.status, "pending_sync");
        assert.equal(original.body && (original.body as { customerId: string }).customerId, "customer-001");

        store.markSynced(original.commandId, "remote-command-001");
        assert.equal(store.countPending(), 1);
        assert.equal(store.countSyncedPendingReview(), 1);
        const visible = store.listForActor(input.tenantId, input.actorId, false);
        assert.equal(visible[0]?.status, "synced_pending_review");
        assert.equal(visible[0]?.remoteCommandId, "remote-command-001");
    } finally {
        store.close();
        rmSync(directory, { recursive: true, force: true });
    }

    console.log("OFFLINE DURABLE STORAGE TEST: PASS");
}

run();

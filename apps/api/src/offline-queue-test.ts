import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { offlineQueueMiddleware } from "./offline-queue";
import { closeOfflineDurableStore, getOfflineDurableStore } from "../../../core/database/offline-persistence";

function tokenFor(roles: string[], tenantId = "offline-api-test-tenant", subject = "offline-api-test-user"): string {
    const secret = process.env.JWT_SECRET as string;
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const claims = Buffer.from(JSON.stringify({
        sub: subject, tenantId, roles, iss: "ghalam-ai", aud: "ghalam-ai-api",
        exp: Math.floor(Date.now() / 1000) + 300
    })).toString("base64url");
    const signature = createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url");
    return `${header}.${claims}.${signature}`;
}

async function run(): Promise<void> {
    const directory = mkdtempSync(join(tmpdir(), "ghalam-offline-api-"));
    process.env.GHALAM_OFFLINE_DB_PATH = join(directory, "offline.sqlite");
    process.env.GHALAM_STORAGE_MODE = "offline-durable";
    process.env.JWT_SECRET = "offline-api-test-secret-which-is-at-least-32-bytes-long";

    const invoke = (options: {
        roles: string[];
        key?: string;
        body?: Record<string, unknown>;
        method?: string;
    }): Promise<{ status: number; body: Record<string, unknown>; nextCalled: boolean }> => new Promise(resolve => {
        let status = 200;
        let responseBody: Record<string, unknown> = {};
        let nextCalled = false;
        const request = {
            method: options.method ?? "POST",
            path: "/api/sales/orders",
            body: options.body ?? { customerId: "customer-1", items: [{ productId: "desk-1", quantity: 1 }] },
            get: (name: string) => {
                if (name.toLowerCase() === "authorization") return `Bearer ${tokenFor(options.roles)}`;
                if (name.toLowerCase() === "idempotency-key") return options.key;
                return undefined;
            },
            is: () => "application/json"
        };
        const response = {
            status(code: number) { status = code; return this; },
            json(value: Record<string, unknown>) { responseBody = value; resolve({ status, body: responseBody, nextCalled }); return this; }
        };
        offlineQueueMiddleware(request as never, response as never, (() => {
            nextCalled = true;
            resolve({ status, body: responseBody, nextCalled });
        }) as never);
    });

    try {
        const first = await invoke({ roles: ["sales"], key: "offline-api-order-001" });
        assert.equal(first.status, 202);
        assert.equal(first.body.queued, true);
        assert.equal(first.body.durable, true);
        assert.equal(first.body.businessOperationPosted, false);
        const firstId = first.body.commandId;

        const duplicate = await invoke({ roles: ["sales"], key: "offline-api-order-001" });
        assert.equal(duplicate.status, 202);
        assert.equal(duplicate.body.duplicate, true);
        assert.equal(duplicate.body.commandId, firstId);
        assert.equal(getOfflineDurableStore().countPending(), 1);

        const missingKey = await invoke({ roles: ["sales"] as string[], body: { customerId: "customer-2", items: [{ productId: "desk-1", quantity: 1 }] } });
        assert.equal(missingKey.status, 428);
        assert.equal(getOfflineDurableStore().countPending(), 1);

        const forbidden = await invoke({ roles: ["support"], key: "offline-api-order-002" });
        assert.equal(forbidden.status, 403);
        assert.equal(getOfflineDurableStore().countPending(), 1);

        const reused = await invoke({ roles: ["sales"], key: "offline-api-order-001", body: { customerId: "different", items: [{ productId: "desk-1", quantity: 1 }] } });
        assert.equal(reused.status, 409);
        assert.equal(getOfflineDurableStore().countPending(), 1);

        console.log("OFFLINE API QUEUE MIDDLEWARE TEST: PASS");
    } finally {
        closeOfflineDurableStore();
        delete process.env.GHALAM_OFFLINE_DB_PATH;
        delete process.env.GHALAM_STORAGE_MODE;
        delete process.env.JWT_SECRET;
        rmSync(directory, { recursive: true, force: true });
    }
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

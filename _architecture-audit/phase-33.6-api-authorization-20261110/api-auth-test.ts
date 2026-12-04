import { createHmac } from "node:crypto";
import app from "./app";

const secret = "api-integration-test-secret-with-at-least-32-bytes";

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function issueToken(tenantId: string, subject = "api-user"): string {
    const header = encode({ alg: "HS256", typ: "JWT" });
    const claims = encode({
        sub: subject,
        tenantId,
        iss: "ghalam-ai",
        aud: "ghalam-ai-api",
        exp: Math.floor(Date.now() / 1000) + 60
    });
    const content = `${header}.${claims}`;
    const signature = createHmac("sha256", secret).update(content).digest("base64url");
    return `${content}.${signature}`;
}

async function run(): Promise<void> {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = secret;
    const server = app.listen(0);

    try {
        await new Promise<void>((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
        const baseUrl = `http://127.0.0.1:${address.port}`;

        const health = await fetch(`${baseUrl}/health`);
        if (health.status !== 200) throw new Error("Health endpoint failed");

        const unauthorized = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tenantId: "tenant-a", intent: "CREATE_OFFER" })
        });
        if (unauthorized.status !== 401) throw new Error("Request without a token was not rejected");

        const forbidden = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a")}` },
            body: JSON.stringify({ tenantId: "tenant-b", intent: "CREATE_OFFER" })
        });
        if (forbidden.status !== 403) throw new Error("Cross-tenant request was not rejected");

        const accepted = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a")}` },
            body: JSON.stringify({
                tenantId: "tenant-a",
                intent: "CREATE_OFFER",
                data: { tenantId: "tenant-b", customerId: "spoofed-user" }
            })
        });
        if (accepted.status !== 200) throw new Error(`Valid request failed with HTTP ${accepted.status}`);
        const payload = await accepted.json() as { result?: { approval?: { tenantId?: string }; offer?: { tenantId?: string; userId?: string; customerId?: string } } };
        if (payload.result?.approval?.tenantId !== "tenant-a") throw new Error("Approval was assigned to an untrusted tenant");
        if (payload.result?.offer?.tenantId !== "tenant-a" || payload.result.offer.userId !== "api-user" || payload.result.offer.customerId !== "api-user") {
            throw new Error("Untrusted request data overrode the authenticated identity");
        }

        console.log("API AUTH INTEGRATION TEST: PASS");
    } finally {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

import { createHmac } from "node:crypto";
import app from "./app";

const secret = "api-integration-test-secret-with-at-least-32-bytes";

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function issueToken(tenantId: string, subject = "api-user", roles: string[] = ["sales"]): string {
    const header = encode({ alg: "HS256", typ: "JWT" });
    const claims = encode({
        sub: subject,
        tenantId,
        iss: "ghalam-ai",
        aud: "ghalam-ai-api",
        roles,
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

        const customerProductWrite = await fetch(`${baseUrl}/api/products`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` },
            body: JSON.stringify({ id: "api-product-1", name: "Protected", category: "desk", price: 1, stock: 1, features: [] })
        });
        if (customerProductWrite.status !== 403) throw new Error("Customer role was allowed to modify the catalog");

        const createdProduct = await fetch(`${baseUrl}/api/products`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` },
            body: JSON.stringify({ tenantId: "tenant-b", id: "api-product-1", name: "Tenant A Product", category: "desk", price: 1, stock: 1, features: [] })
        });
        if (createdProduct.status !== 201) throw new Error("Inventory role could not create a product");
        const tenantAProducts = await fetch(`${baseUrl}/api/products`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` }
        });
        const tenantBProducts = await fetch(`${baseUrl}/api/products`, {
            headers: { authorization: `Bearer ${issueToken("tenant-b", "inventory-user", ["inventory"])}` }
        });
        const tenantAData = await tenantAProducts.json() as { products: Array<{ id: string }> };
        const tenantBData = await tenantBProducts.json() as { products: Array<{ id: string }> };
        if (!tenantAData.products.some(product => product.id === "api-product-1") || tenantBData.products.some(product => product.id === "api-product-1")) {
            throw new Error("Product API did not enforce authenticated tenant scoping");
        }

        const unauthorizedRole = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` },
            body: JSON.stringify({ tenantId: "tenant-a", intent: "CREATE_OFFER" })
        });
        if (unauthorizedRole.status !== 403) throw new Error("Role without offer permission was accepted");

        const accepted = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a")}` },
            body: JSON.stringify({
                tenantId: "tenant-a",
                intent: "CREATE_OFFER",
                data: { tenantId: "tenant-b", customerId: "spoofed-user", roles: ["admin"] }
            })
        });
        if (accepted.status !== 200) throw new Error(`Valid request failed with HTTP ${accepted.status}`);
        const payload = await accepted.json() as { result?: { approval?: { id?: string; tenantId?: string }; offer?: { tenantId?: string; userId?: string; customerId?: string } } };
        if (payload.result?.approval?.tenantId !== "tenant-a") throw new Error("Approval was assigned to an untrusted tenant");
        if (payload.result?.offer?.tenantId !== "tenant-a" || payload.result.offer.userId !== "api-user" || payload.result.offer.customerId !== "api-user") {
            throw new Error("Untrusted request data overrode the authenticated identity");
        }
        const approvalId = payload.result.approval?.id;
        if (!approvalId) throw new Error("Offer did not create an approval record");
        const customerApprovalList = await fetch(`${baseUrl}/api/approvals`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` }
        });
        if (customerApprovalList.status !== 403) throw new Error("Customer role was allowed to list approvals");
        const adminApproval = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
            method: "POST",
            headers: { authorization: `Bearer ${issueToken("tenant-a", "admin-user", ["admin"])}` }
        });
        if (adminApproval.status !== 200) throw new Error("Tenant admin could not approve its offer");
        const adminApprovalPayload = await adminApproval.json() as { approval?: { approved?: boolean; approvedBy?: string; approvedAt?: string } };
        if (!adminApprovalPayload.approval?.approved || adminApprovalPayload.approval.approvedBy !== "admin-user" || !adminApprovalPayload.approval.approvedAt) {
            throw new Error("Approval audit actor or timestamp was not recorded");
        }
        const crossTenantApproval = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
            method: "POST",
            headers: { authorization: `Bearer ${issueToken("tenant-b", "admin-user", ["admin"])}` }
        });
        if (crossTenantApproval.status !== 404) throw new Error("Approval was accessible across tenants");

        const customerKnowledgeWrite = await fetch(`${baseUrl}/api/rag/knowledge`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` },
            body: JSON.stringify({ id: "knowledge-1", text: "private tenant fact" })
        });
        if (customerKnowledgeWrite.status !== 403) throw new Error("Customer role was allowed to write RAG knowledge");
        const knowledgeWrite = await fetch(`${baseUrl}/api/rag/knowledge`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` },
            body: JSON.stringify({ tenantId: "tenant-b", id: "knowledge-1", text: "private tenant fact" })
        });
        if (knowledgeWrite.status !== 201) throw new Error("Inventory role could not add RAG knowledge");
        const tenantAQuery = await fetch(`${baseUrl}/api/rag/query`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a")}` },
            body: JSON.stringify({ query: "private tenant fact" })
        });
        const tenantAResult = await tenantAQuery.json() as { result?: { answer?: string } };
        if (!tenantAResult.result?.answer?.includes("private tenant fact")) throw new Error("RAG did not retrieve same-tenant knowledge");
        const tenantBQuery = await fetch(`${baseUrl}/api/rag/query`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-b")}` },
            body: JSON.stringify({ query: "private tenant fact" })
        });
        const tenantBResult = await tenantBQuery.json() as { result?: { answer?: string } };
        if (tenantBResult.result?.answer?.includes("private tenant fact")) throw new Error("RAG returned another tenant's knowledge");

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

import { createHmac } from "node:crypto";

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
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.JWT_SECRET = secret;

    // This integration test exercises the deterministic in-memory API adapter.
    // Import the app only after disabling DATABASE_URL because repositories and
    // the audit store select their backing implementation at module initialization.
    delete process.env.DATABASE_URL;
    const { default: app } = await import("./app");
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
        const liveness = await fetch(`${baseUrl}/health/live`);
        if (liveness.status !== 200) throw new Error("Liveness endpoint failed");
        const previousNodeEnv = process.env.NODE_ENV;
        let productionWithoutDatabase: Response;
        try {
            process.env.NODE_ENV = "production";
            delete process.env.DATABASE_URL;
            productionWithoutDatabase = await fetch(`${baseUrl}/health/ready`);
        } finally {
            if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = previousNodeEnv;
        }
        if (productionWithoutDatabase.status !== 503) throw new Error("Production readiness accepted missing persistent storage");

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
        const duplicateProduct = await fetch(`${baseUrl}/api/products`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` },
            body: JSON.stringify({ id: "api-product-1", name: "Duplicate", category: "desk", price: 1, stock: 1, features: [] })
        });
        if (duplicateProduct.status !== 409) throw new Error("Duplicate product id was not rejected");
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
        const updatedProduct = await fetch(`${baseUrl}/api/products/api-product-1`, {
            method: "PUT",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` },
            body: JSON.stringify({ name: "Updated Tenant A Product" })
        });
        if (updatedProduct.status !== 200) throw new Error("Inventory role could not update its product");
        const stockUrl = `${baseUrl}/api/products/api-product-1/stock-movements`;
        const stockHeaders = { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}`, "Idempotency-Key": "stock-add-001" };
        const stockReceive = await fetch(stockUrl, { method: "POST", headers: stockHeaders, body: JSON.stringify({ type: "receive", quantity: 5, reason: "Opening receipt" }) });
        const stockReceiveBody = await stockReceive.json() as { product?: { stock: number }; replayed?: boolean };
        if (stockReceive.status !== 201 || stockReceiveBody.product?.stock !== 6 || stockReceiveBody.replayed) throw new Error("Stock receipt did not update inventory");
        const stockReplay = await fetch(stockUrl, { method: "POST", headers: stockHeaders, body: JSON.stringify({ type: "receive", quantity: 5, reason: "Opening receipt" }) });
        const stockReplayBody = await stockReplay.json() as { product?: { stock: number }; replayed?: boolean };
        if (stockReplay.status !== 200 || stockReplayBody.product?.stock !== 6 || !stockReplayBody.replayed) throw new Error("Stock idempotency replay applied movement more than once");
        const reusedStockKey = await fetch(stockUrl, { method: "POST", headers: stockHeaders, body: JSON.stringify({ type: "receive", quantity: 6, reason: "Different operation" }) });
        if (reusedStockKey.status !== 409) throw new Error("Stock idempotency key was reused with a different request");
        const insufficientIssue = await fetch(stockUrl, { method: "POST", headers: { ...stockHeaders, "Idempotency-Key": "stock-issue-too-many" }, body: JSON.stringify({ type: "issue", quantity: 7, reason: "Insufficient stock check" }) });
        if (insufficientIssue.status !== 409) throw new Error("Stock ledger allowed a negative inventory balance");
        const stockIssue = await fetch(stockUrl, { method: "POST", headers: { ...stockHeaders, "Idempotency-Key": "stock-issue-001" }, body: JSON.stringify({ type: "issue", quantity: 2, reason: "Order fulfillment" }) });
        const stockIssueBody = await stockIssue.json() as { product?: { stock: number }; movement?: { delta: number } };
        if (stockIssue.status !== 201 || stockIssueBody.product?.stock !== 4 || stockIssueBody.movement?.delta !== -2) throw new Error("Stock issue did not produce a correct movement record");
        const stockHistory = await fetch(stockUrl, { headers: { authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` } });
        const stockHistoryBody = await stockHistory.json() as { movements?: Array<{ type: string; reason: string }> };
        if (stockHistory.status !== 200 || stockHistoryBody.movements?.length !== 3 || !stockHistoryBody.movements.some(movement => movement.reason === "Order fulfillment") || !stockHistoryBody.movements.some(movement => movement.reason === "Opening stock at product creation")) throw new Error("Stock movement history was not available to inventory role or omitted opening balance");
        const customerStockHistory = await fetch(stockUrl, { headers: { authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` } });
        if (customerStockHistory.status !== 403) throw new Error("Customer role was allowed to read inventory history");
        const crossTenantStockHistory = await fetch(stockUrl, { headers: { authorization: `Bearer ${issueToken("tenant-b", "inventory-user", ["inventory"])}` } });
        if (crossTenantStockHistory.status !== 404) throw new Error("Inventory history crossed tenant boundaries");
        const directStockEdit = await fetch(`${baseUrl}/api/products/api-product-1`, {
            method: "PUT",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` },
            body: JSON.stringify({ stock: 99 })
        });
        if (directStockEdit.status !== 400) throw new Error("Direct product update bypassed the stock ledger");
        const deletedProduct = await fetch(`${baseUrl}/api/products/api-product-1`, {
            method: "DELETE",
            headers: { authorization: `Bearer ${issueToken("tenant-a", "inventory-user", ["inventory"])}` }
        });
        if (deletedProduct.status !== 204) throw new Error("Inventory role could not delete its product");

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
        const conversationTurn = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "api-user", ["sales"])}` },
            body: JSON.stringify({ tenantId: "tenant-a", message: "سلام" })
        });
        if (conversationTurn.status !== 200) throw new Error("AI message was not accepted for conversation memory");
        const ownConversation = await fetch(`${baseUrl}/api/conversations?userId=spoofed-user`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "api-user", ["sales"])}` }
        });
        const ownConversationPayload = await ownConversation.json() as { messages?: Array<{ tenantId: string; userId: string; content: string }> };
        if (!ownConversationPayload.messages?.some(message => message.tenantId === "tenant-a" && message.userId === "api-user" && message.content === "سلام")) {
            throw new Error("Conversation endpoint failed to return the caller's own tenant-scoped messages");
        }
        const otherTenantConversation = await fetch(`${baseUrl}/api/conversations`, {
            headers: { authorization: `Bearer ${issueToken("tenant-b", "api-user", ["sales"])}` }
        });
        const otherTenantConversationPayload = await otherTenantConversation.json() as { messages?: unknown[] };
        if (otherTenantConversationPayload.messages?.length !== 0) throw new Error("Conversation history crossed tenant boundaries");
        const salesAuditRead = await fetch(`${baseUrl}/api/audit`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "api-user", ["sales"])}` }
        });
        if (salesAuditRead.status !== 403) throw new Error("Non-admin role was allowed to read the audit trail");
        const adminAuditRead = await fetch(`${baseUrl}/api/audit?limit=25`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "admin-user", ["admin"])}` }
        });
        const auditPayload = await adminAuditRead.json() as { events?: Array<{ tenantId: string; actorId: string; action: string; outcome: string; details: Record<string, unknown> }> };
        if (adminAuditRead.status !== 200 || !auditPayload.events?.some(event => event.tenantId === "tenant-a" && event.actorId === "api-user" && event.action === "ai.process" && event.outcome === "SUCCEEDED")) {
            throw new Error("AI request success was not recorded in the tenant audit trail");
        }
        if (!auditPayload.events?.some(event => event.actorId === "customer-1" && event.outcome === "FAILED" && event.details.errorCode === "FORBIDDEN_ACTION")) {
            throw new Error("Rejected AI action was not recorded in the tenant audit trail");
        }
        const tenantBAuditRead = await fetch(`${baseUrl}/api/audit`, {
            headers: { authorization: `Bearer ${issueToken("tenant-b", "admin-user", ["admin"])}` }
        });
        const tenantBAuditPayload = await tenantBAuditRead.json() as { events?: Array<{ tenantId: string; resourceId: string }> };
        if (tenantBAuditRead.status !== 200 || tenantBAuditPayload.events?.some(event => event.tenantId !== "tenant-b")) {
            throw new Error("Audit events crossed tenant boundaries");
        }
        const invalidAuditLimit = await fetch(`${baseUrl}/api/audit?limit=501`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "admin-user", ["admin"])}` }
        });
        if (invalidAuditLimit.status !== 400) throw new Error("Audit endpoint accepted an invalid page limit");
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

        const customerProfileDenied = await fetch(`${baseUrl}/api/customers`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` }
        });
        if (customerProfileDenied.status !== 403) throw new Error("Customer role was allowed to read CRM personal data");
        const customerCreated = await fetch(`${baseUrl}/api/customers`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ name: "Test Customer", phone: "+12025550123", email: "TEST@example.com" })
        });
        if (customerCreated.status !== 201) throw new Error("Sales role could not create a customer profile");
        const customerPayload = await customerCreated.json() as { customer?: { id?: string; tenantId?: string; email?: string } };
        if (!customerPayload.customer?.id || customerPayload.customer.tenantId !== "tenant-a" || customerPayload.customer.email !== "test@example.com") {
            throw new Error("Customer profile was not normalized or tenant-bound");
        }
        const customerCrossTenant = await fetch(`${baseUrl}/api/customers/${customerPayload.customer.id}`, {
            headers: { authorization: `Bearer ${issueToken("tenant-b", "sales-user", ["sales"])}` }
        });
        if (customerCrossTenant.status !== 404) throw new Error("CRM profile was accessible across tenants");

        const customerLeadReadDenied = await fetch(`${baseUrl}/api/sales/leads`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}` }
        });
        if (customerLeadReadDenied.status !== 403) throw new Error("Customer role was allowed to read the sales pipeline");
        const customerSalesOrderDenied = await fetch(`${baseUrl}/api/sales/orders`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${issueToken("tenant-a", "customer-1", ["customer"])}`,
                "Idempotency-Key": "customer-must-not-create-order"
            },
            body: JSON.stringify({ customerId: customerPayload.customer.id, items: [{ productId: "hidden-product", quantity: 1 }] })
        });
        if (customerSalesOrderDenied.status !== 403) throw new Error("Customer role was allowed to create a sales order or inspect persistent storage availability");
        const missingCustomerLead = await fetch(`${baseUrl}/api/sales/leads`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ customerId: "missing-customer", value: 1000 })
        });
        if (missingCustomerLead.status !== 404) throw new Error("Sales lead accepted a customer that does not exist in the tenant");
        const spoofedLead = await fetch(`${baseUrl}/api/sales/leads`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ tenantId: "tenant-b", customerId: customerPayload.customer.id, value: 1000 })
        });
        if (spoofedLead.status !== 400) throw new Error("Sales lead accepted a client-supplied tenant id");
        const leadCreated = await fetch(`${baseUrl}/api/sales/leads`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ customerId: customerPayload.customer.id, value: 5_000_000 })
        });
        if (leadCreated.status !== 201) throw new Error(`Sales role could not create a lead (HTTP ${leadCreated.status})`);
        const leadPayload = await leadCreated.json() as { lead?: { id?: string; tenantId?: string; customerId?: string; stage?: string; value?: number } };
        const createdLead = leadPayload.lead;
        if (!createdLead?.id || createdLead.tenantId !== "tenant-a" || createdLead.customerId !== customerPayload.customer.id || createdLead.stage !== "new" || createdLead.value !== 5_000_000) {
            throw new Error("Sales lead was not persisted with server-controlled tenant/customer/stage data");
        }
        const tenantBLeads = await fetch(`${baseUrl}/api/sales/leads`, {
            headers: { authorization: `Bearer ${issueToken("tenant-b", "sales-user", ["sales"])}` }
        });
        const tenantBLeadPayload = await tenantBLeads.json() as { leads?: Array<{ id: string }> };
        if (tenantBLeads.status !== 200 || tenantBLeadPayload.leads?.some(lead => lead.id === createdLead.id)) {
            throw new Error("Sales pipeline crossed tenant boundaries");
        }
        const invalidLeadJump = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "won" })
        });
        if (invalidLeadJump.status !== 409) throw new Error("Sales pipeline allowed an invalid stage transition");
        const qualifiedLead = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "qualified" })
        });
        if (qualifiedLead.status !== 200) throw new Error("Sales pipeline rejected the new-to-qualified transition");
        const proposedLead = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "proposal" })
        });
        if (proposedLead.status !== 200) throw new Error("Sales pipeline rejected the qualified-to-proposal transition");
        const wonLead = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "won" })
        });
        if (wonLead.status !== 200) throw new Error("Sales pipeline rejected the proposal-to-won transition");
        const reopenedWonLead = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-a", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "lost" })
        });
        if (reopenedWonLead.status !== 409) throw new Error("Terminal won lead was allowed to change stage");
        const crossTenantLeadUpdate = await fetch(`${baseUrl}/api/sales/leads/${createdLead.id}/stage`, {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueToken("tenant-b", "sales-user", ["sales"])}` },
            body: JSON.stringify({ stage: "qualified" })
        });
        if (crossTenantLeadUpdate.status !== 404) throw new Error("Sales lead was mutable across tenants");

        const fullAuditRead = await fetch(`${baseUrl}/api/audit?limit=500`, {
            headers: { authorization: `Bearer ${issueToken("tenant-a", "admin-user", ["admin"])}` }
        });
        const fullAuditPayload = await fullAuditRead.json() as { events?: Array<{ action: string; outcome: string; resourceId: string; actorId: string; details: Record<string, unknown> }> };
        const auditedActions = new Set(fullAuditPayload.events?.map(event => event.action));
        for (const action of ["product.create", "product.update", "product.delete", "inventory.stock.receive", "inventory.stock.issue", "approval.approve", "knowledge.create", "customer.create", "sales.lead.create", "sales.lead.stage.update"]) {
            if (!auditedActions.has(action)) throw new Error(`Mutation ${action} was not audited`);
        }
        if (!fullAuditPayload.events?.some(event => event.action === "product.create" && event.outcome === "FAILED")) {
            throw new Error("Rejected product mutation was not recorded in the audit trail");
        }
        if (!fullAuditPayload.events?.some(event => event.action === "authorization.denied" && event.actorId === "customer-1" && event.resourceId === "PRODUCT_CREATE")) {
            throw new Error("Denied API authorization was not recorded in the audit trail");
        }
        const customerAudit = fullAuditPayload.events?.find(event => event.action === "customer.create");
        if (JSON.stringify(customerAudit?.details).includes("Test Customer") || JSON.stringify(customerAudit?.details).includes("test@example.com")) {
            throw new Error("Customer PII was included in audit details");
        }

        console.log("API AUTH INTEGRATION TEST: PASS");
    } finally {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previousDatabaseUrl;
    }
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

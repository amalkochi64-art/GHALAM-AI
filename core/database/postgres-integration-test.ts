import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PostgresDatabase } from "./postgres-database";
import { closeSharedDatabase } from "./shared-database";
import { PostgresProductRepository } from "./postgres-product-repository";
import { PostgresCustomerRepository } from "./postgres-customer-repository";
import { PostgresSalesPipeline } from "./postgres-sales-pipeline";
import { PostgresSalesOrderService } from "./postgres-sales-order-service";
import { PostgresLearningRepository } from "../intelligence/persistence/postgres-learning-repository";
import { LearningEngine } from "../intelligence/learning-engine";
import { createTenantContext } from "../tenant/tenant-context";

const API_TEST_JWT_SECRET = "ghalam-postgres-api-integration-secret-2026";

function encodeBase64Url(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function issueApiTestToken(tenantId: string, subject: string, roles: string[]): string {
    const header = encodeBase64Url({ alg: "HS256", typ: "JWT" });
    const claims = encodeBase64Url({
        sub: subject,
        tenantId,
        iss: "ghalam-ai",
        aud: "ghalam-ai-api",
        roles,
        exp: Math.floor(Date.now() / 1000) + 120
    });
    const content = `${header}.${claims}`;
    const signature = createHmac("sha256", API_TEST_JWT_SECRET).update(content).digest("base64url");
    return `${content}.${signature}`;
}

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED_FOR_POSTGRES_INTEGRATION_TEST");
    const database = PostgresDatabase.fromEnvironment();
    const tenantA = `integration-a-${randomUUID()}`;
    const tenantB = `integration-b-${randomUUID()}`;
    const productId = `stock-${randomUUID()}`;
    const orderProductId = `order-${randomUUID()}`;
    const rollbackProductAId = `a-rollback-${randomUUID()}`;
    const rollbackProductZId = `z-rollback-${randomUUID()}`;
    const orderCustomerId = `customer-${randomUUID()}`;
    const orderLeadId = `lead-${randomUUID()}`;
    const orderRequestKey = `order-request-${randomUUID()}`;
    const rollbackRequestKey = `rollback-request-${randomUUID()}`;
    let migrated = false;
    let apiServer: Server | undefined;
    const previousJwtSecret = process.env.JWT_SECRET;
    const previousLearningPersistence = process.env.GHALAM_LEARNING_PERSISTENCE;

    try {
        await database.migrate();
        await database.migrate();
        migrated = true;
        const versions = await database.query<{ version: number }>("SELECT version FROM schema_migrations ORDER BY version");
        for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
            if (!versions.rows.some(row => Number(row.version) === version)) throw new Error(`MIGRATION_${version}_MISSING`);
        }

        const learning = new PostgresLearningRepository(database);
        const learningContextA = createTenantContext(tenantA, "integration-manager-a");
        const learningContextB = createTenantContext(tenantB, "integration-manager-b");
        const experienceId = `experience-${randomUUID()}`;
        const learningExperience = {
            id: experienceId,
            tenantId: tenantA,
            actorId: learningContextA.identityId,
            agentId: "sales-agent",
            capability: "quotation",
            learningSignalKey: `quote-${randomUUID()}`,
            outcome: "succeeded" as const,
            feedbackScore: null,
            inputSummary: "Integration test quotation request",
            outputSummary: "Integration test quotation result",
            recordedAt: new Date()
        };
        await learning.appendExperience(learningContextA, learningExperience);
        await learning.appendExperience(learningContextA, learningExperience);
        const tenantAExperiences = await learning.listExperiences(learningContextA, { signalKey: learningExperience.learningSignalKey });
        const tenantBExperiences = await learning.listExperiences(learningContextB, { signalKey: learningExperience.learningSignalKey });
        if (tenantAExperiences.length !== 1 || tenantBExperiences.length !== 0) {
            throw new Error("AI_LEARNING_EXPERIENCE_IDEMPOTENCY_OR_TENANT_ISOLATION_FAILED");
        }
        if (!(await learning.setFeedback(learningContextA, experienceId, 0.9, "integration feedback"))) {
            throw new Error("AI_LEARNING_FEEDBACK_WRITE_FAILED");
        }
        const updatedExperience = (await learning.listExperiences(learningContextA, { signalKey: learningExperience.learningSignalKey }))[0];
        if (updatedExperience.feedbackScore !== 0.9 || updatedExperience.feedbackNote !== "integration feedback") {
            throw new Error("AI_LEARNING_FEEDBACK_READBACK_FAILED");
        }
        const proposalSignal = `proposal-${randomUUID()}`;
        const proposal = await learning.createProposal(learningContextA, {
            id: `proposal-${randomUUID()}`,
            tenantId: tenantA,
            signalKey: proposalSignal,
            recommendation: "Integration-only proposal; do not apply automatically",
            evidenceExperienceIds: [experienceId, `evidence-${randomUUID()}`, `evidence-${randomUUID()}`],
            supportCount: 3,
            averageFeedbackScore: 0.9,
            status: "proposed",
            updatedAt: new Date()
        });
        const proposalReplay = await learning.createProposal(learningContextA, {
            id: `proposal-replay-${randomUUID()}`,
            tenantId: tenantA,
            signalKey: proposalSignal,
            recommendation: "Duplicate integration proposal",
            evidenceExperienceIds: [experienceId],
            supportCount: 3,
            averageFeedbackScore: 0.9,
            status: "proposed",
            updatedAt: new Date()
        });
        if (proposal.id !== proposalReplay.id || (await learning.listProposals(learningContextB)).length !== 0) {
            throw new Error("AI_LEARNING_PROPOSAL_DEDUPLICATION_OR_TENANT_ISOLATION_FAILED");
        }
        const approvedProposal = await learning.transitionProposal(learningContextA, proposal.id, "approved", "integration-manager-a");
        if (!approvedProposal || approvedProposal.status !== "approved" || approvedProposal.approvedBy !== "integration-manager-a") {
            throw new Error("AI_LEARNING_PROPOSAL_APPROVAL_TRANSITION_FAILED");
        }
        console.log("POSTGRES AI LEARNING PERSISTENCE TEST: PASS");

        // Exercise the actual Express HTTP route. The app and its singleton AIKernel
        // are imported only after selecting the PostgreSQL learning adapter.
        process.env.JWT_SECRET = API_TEST_JWT_SECRET;
        process.env.GHALAM_LEARNING_PERSISTENCE = "postgres";
        const { default: apiApp } = await import("../../apps/api/src/app");
        apiServer = apiApp.listen(0, "127.0.0.1");
        await new Promise<void>((resolve, reject) => {
            apiServer!.once("listening", resolve);
            apiServer!.once("error", reject);
        });
        const address = apiServer.address();
        if (!address || typeof address === "string") throw new Error("POSTGRES_API_TEST_SERVER_BIND_FAILED");
        const baseUrl = `http://127.0.0.1:${address.port}`;
        const apiActorId = `integration-api-actor-${randomUUID()}`;
        const salesToken = issueApiTestToken(tenantA, apiActorId, ["sales"]);
        const inventoryActorId = `integration-inventory-actor-${randomUUID()}`;
        const inventoryToken = issueApiTestToken(tenantA, inventoryActorId, ["inventory"]);
        const apiContext = createTenantContext(tenantA, apiActorId);

        const aiResponse = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}` },
            body: JSON.stringify({ tenantId: tenantA, intent: "PING", data: { integrationProbe: true } })
        });
        if (aiResponse.status !== 200) {
            throw new Error(`POSTGRES_API_AI_ROUTE_FAILED_${aiResponse.status}`);
        }
        const apiCaptured = await learning.listExperiences(apiContext, { signalKey: "api:ping" });
        if (apiCaptured.length !== 1 || apiCaptured[0].outcome !== "succeeded" || apiCaptured[0].actorId !== apiActorId ||
            apiCaptured[0].inputSummary.includes(apiActorId) || apiCaptured[0].outputSummary.includes(apiActorId)) {
            throw new Error("LIVE_HTTP_API_LEARNING_OUTCOME_NOT_PERSISTED_OR_PRIVACY_CHECK_FAILED");
        }
        const deniedActorId = `integration-denied-actor-${randomUUID()}`;
        const deniedResponse = await fetch(`${baseUrl}/api/ai/process`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${issueApiTestToken(tenantA, deniedActorId, ["customer"])}` },
            body: JSON.stringify({ tenantId: tenantA, intent: "CREATE_OFFER", data: { integrationProbe: true } })
        });
        const deniedContext = createTenantContext(tenantA, deniedActorId);
        const deniedLearning = await learning.listExperiences(deniedContext, { signalKey: "api:create_offer" });
        if (deniedResponse.status !== 403 || deniedLearning.length !== 1 || deniedLearning[0].outcome !== "failed") {
            throw new Error("LIVE_HTTP_API_FAILED_OUTCOME_NOT_PERSISTED");
        }
        console.log("POSTGRES HTTP API -> AI LEARNING PERSISTENCE TEST: PASS");

        // Full HTTP path: customer -> lead qualification -> catalog product -> order -> stock.
        const customerResponse = await fetch(`${baseUrl}/api/customers`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}` },
            body: JSON.stringify({ name: "API integration customer", phone: `+1-${randomUUID().slice(0, 8)}` })
        });
        if (customerResponse.status !== 201) throw new Error(`POSTGRES_API_CUSTOMER_CREATE_FAILED_${customerResponse.status}`);
        const customerBody = await customerResponse.json() as { customer?: { id: string } };
        const apiCustomerId = customerBody.customer?.id;
        if (!apiCustomerId) throw new Error("POSTGRES_API_CUSTOMER_ID_MISSING");

        const leadResponse = await fetch(`${baseUrl}/api/sales/leads`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}` },
            body: JSON.stringify({ customerId: apiCustomerId, value: 100 })
        });
        if (leadResponse.status !== 201) throw new Error(`POSTGRES_API_LEAD_CREATE_FAILED_${leadResponse.status}`);
        const leadBody = await leadResponse.json() as { lead?: { id: string } };
        const apiLeadId = leadBody.lead?.id;
        if (!apiLeadId) throw new Error("POSTGRES_API_LEAD_ID_MISSING");

        for (const stage of ["qualified", "proposal"]) {
            const stageResponse = await fetch(`${baseUrl}/api/sales/leads/${apiLeadId}/stage`, {
                method: "PATCH",
                headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}` },
                body: JSON.stringify({ stage })
            });
            if (stageResponse.status !== 200) throw new Error(`POSTGRES_API_LEAD_STAGE_${stage.toUpperCase()}_FAILED_${stageResponse.status}`);
        }

        const apiProductId = `api-product-${randomUUID()}`;
        const productResponse = await fetch(`${baseUrl}/api/products`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${inventoryToken}` },
            body: JSON.stringify({ id: apiProductId, name: "API integration desk", category: "management-desk", price: 75.25, stock: 4, features: [] })
        });
        if (productResponse.status !== 201) throw new Error(`POSTGRES_API_PRODUCT_CREATE_FAILED_${productResponse.status}`);

        const apiOrderKey = `api-order-${randomUUID()}`;
        const orderBody = { customerId: apiCustomerId, leadId: apiLeadId, items: [{ productId: apiProductId, quantity: 2 }] };
        const apiOrderResponse = await fetch(`${baseUrl}/api/sales/orders`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}`, "Idempotency-Key": apiOrderKey },
            body: JSON.stringify(orderBody)
        });
        if (apiOrderResponse.status !== 201) throw new Error(`POSTGRES_API_SALES_ORDER_CREATE_FAILED_${apiOrderResponse.status}`);
        const apiOrderResult = await apiOrderResponse.json() as { order?: { id: string; total: number }; replayed?: boolean };
        if (!apiOrderResult.order?.id || apiOrderResult.order.total !== 150.5 || apiOrderResult.replayed) {
            throw new Error("POSTGRES_API_SALES_ORDER_RESULT_INVALID");
        }

        const apiOrderReplayResponse = await fetch(`${baseUrl}/api/sales/orders`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${salesToken}`, "Idempotency-Key": apiOrderKey },
            body: JSON.stringify(orderBody)
        });
        const apiOrderReplay = await apiOrderReplayResponse.json() as { order?: { id: string }; replayed?: boolean };
        const products = new PostgresProductRepository(database);
        const sales = new PostgresSalesPipeline(database);
        const customers = new PostgresCustomerRepository(database);
        const orders = new PostgresSalesOrderService(database);
        if (apiOrderReplayResponse.status !== 200 || !apiOrderReplay.replayed ||
            apiOrderReplay.order?.id !== apiOrderResult.order.id ||
            (await products.findById(apiProductId, tenantA))?.stock !== 2 ||
            (await sales.find(apiLeadId, tenantA))?.stage !== "won") {
            throw new Error("POSTGRES_API_SALES_ORDER_REPLAY_OR_STOCK_CONSISTENCY_FAILED");
        }
        const crossTenantOrderRead = await fetch(`${baseUrl}/api/sales/orders/${apiOrderResult.order.id}`, {
            headers: { authorization: `Bearer ${issueApiTestToken(tenantB, `tenant-b-reader-${randomUUID()}`, ["sales"])}` }
        });
        if (crossTenantOrderRead.status !== 404) throw new Error("POSTGRES_API_ORDER_CROSSED_TENANT_BOUNDARY");
        const apiStockHistoryResponse = await fetch(`${baseUrl}/api/products/${apiProductId}/stock-movements`, {
            headers: { authorization: `Bearer ${inventoryToken}` }
        });
        const apiStockHistory = await apiStockHistoryResponse.json() as { movements?: Array<{ type: string; quantity: number; reason: string }> };
        if (apiStockHistoryResponse.status !== 200 ||
            !apiStockHistory.movements?.some(movement => movement.type === "issue" && movement.quantity === 2 && movement.reason.includes(apiOrderResult.order!.id))) {
            throw new Error("POSTGRES_API_ORDER_DID_NOT_WRITE_INVENTORY_LEDGER");
        }
        console.log("POSTGRES HTTP CUSTOMER -> SALES -> INVENTORY TEST: PASS");

        await customers.create({
            tenantId: tenantA,
            id: orderCustomerId,
            name: "Integration order customer",
            score: 0,
            createdAt: new Date()
        });
        await sales.create({
            tenantId: tenantA,
            id: orderLeadId,
            customerId: orderCustomerId,
            stage: "negotiation",
            value: 100,
            createdAt: new Date()
        });
        await products.add({
            id: orderProductId, name: "Integration order product", category: "test", price: 125.50, stock: 5, features: []
        }, tenantA, "integration-actor");

        const orderInput = {
            tenantId: tenantA,
            customerId: orderCustomerId,
            leadId: orderLeadId,
            actorId: "integration-actor",
            requestKey: orderRequestKey,
            items: [{ productId: orderProductId, quantity: 2 }]
        };
        const orderResult = await orders.create(orderInput);
        if (orderResult.replayed || orderResult.order.total !== 251 || orderResult.order.status !== "confirmed") {
            throw new Error("SALES_ORDER_CREATE_OR_TOTAL_FAILED");
        }
        if ((await products.findById(orderProductId, tenantA))?.stock !== 3) {
            throw new Error("SALES_ORDER_DID_NOT_DEDUCT_INVENTORY");
        }
        if ((await sales.find(orderLeadId, tenantA))?.stage !== "won") {
            throw new Error("SALES_ORDER_DID_NOT_CONVERT_LEAD");
        }
        const orderReplay = await orders.create(orderInput);
        if (!orderReplay.replayed || orderReplay.order.id !== orderResult.order.id ||
            (await products.findById(orderProductId, tenantA))?.stock !== 3) {
            throw new Error("SALES_ORDER_IDEMPOTENCY_FAILED");
        }

        let orderKeyConflictRejected = false;
        try {
            await orders.create({ ...orderInput, items: [{ productId: orderProductId, quantity: 1 }] });
        } catch (error) {
            orderKeyConflictRejected = error instanceof Error && error.message === "IDEMPOTENCY_KEY_REUSED";
        }
        if (!orderKeyConflictRejected) throw new Error("SALES_ORDER_IDEMPOTENCY_KEY_CONFLICT_NOT_REJECTED");

        await products.add({
            id: rollbackProductAId, name: "Rollback product A", category: "test", price: 10, stock: 5, features: []
        }, tenantA, "integration-actor");
        await products.add({
            id: rollbackProductZId, name: "Rollback product Z", category: "test", price: 10, stock: 1, features: []
        }, tenantA, "integration-actor");
        let orderStockFailureRejected = false;
        try {
            await orders.create({
                tenantId: tenantA,
                customerId: orderCustomerId,
                actorId: "integration-actor",
                requestKey: rollbackRequestKey,
                items: [
                    { productId: rollbackProductZId, quantity: 2 },
                    { productId: rollbackProductAId, quantity: 1 }
                ]
            });
        } catch (error) {
            orderStockFailureRejected = error instanceof Error && error.message === "INSUFFICIENT_STOCK";
        }
        const rollbackStock = await products.findById(rollbackProductAId, tenantA);
        const rollbackOrderCount = await database.query<{ count: string }>(
            "SELECT COUNT(*)::text AS count FROM sales_orders WHERE tenant_id = $1 AND request_key = $2",
            [tenantA, rollbackRequestKey]
        );
        if (!orderStockFailureRejected || rollbackStock?.stock !== 5 || Number(rollbackOrderCount.rows[0]?.count) !== 0) {
            throw new Error("SALES_ORDER_MULTI_LINE_FAILURE_WAS_NOT_ATOMIC");
        }
        console.log("POSTGRES CUSTOMER -> SALES ORDER -> INVENTORY TEST: PASS");

        const created = await products.add({
            id: productId, name: "Integration stock item", category: "test", price: 10, stock: 3, features: []
        }, tenantA, "integration-actor");
        if (created.stock !== 3) throw new Error("OPENING_STOCK_NOT_APPLIED");

        const openingHistory = await products.getStockMovements(productId, tenantA, 10);
        if (openingHistory.length !== 1 || openingHistory[0].type !== "receive" || openingHistory[0].quantity !== 3 || openingHistory[0].actorId !== "integration-actor") {
            throw new Error("OPENING_STOCK_LEDGER_INVALID");
        }

        const first = await products.recordStockMovement({
            id: productId, tenantId: tenantA, actorId: "integration-actor", type: "issue", quantity: 1,
            reason: "Integration sale", requestKey: "integration-issue-1"
        });
        const replay = await products.recordStockMovement({
            id: productId, tenantId: tenantA, actorId: "integration-actor", type: "issue", quantity: 1,
            reason: "Integration sale", requestKey: "integration-issue-1"
        });
        if (first.product.stock !== 2 || first.replayed || replay.product.stock !== 2 || !replay.replayed) throw new Error("IDEMPOTENT_STOCK_MOVEMENT_FAILED");

        let conflictingKeyRejected = false;
        try {
            await products.recordStockMovement({
                id: productId, tenantId: tenantA, actorId: "integration-actor", type: "issue", quantity: 2,
                reason: "Different sale", requestKey: "integration-issue-1"
            });
        } catch (error) {
            conflictingKeyRejected = error instanceof Error && error.message === "IDEMPOTENCY_KEY_REUSED";
        }
        if (!conflictingKeyRejected) throw new Error("IDEMPOTENCY_KEY_CONFLICT_NOT_REJECTED");

        let insufficientStockRejected = false;
        try {
            await products.recordStockMovement({
                id: productId, tenantId: tenantA, actorId: "integration-actor", type: "issue", quantity: 3,
                reason: "Too large", requestKey: "integration-issue-too-large"
            });
        } catch (error) {
            insufficientStockRejected = error instanceof Error && error.message === "INSUFFICIENT_STOCK";
        }
        if (!insufficientStockRejected || (await products.findById(productId, tenantA))?.stock !== 2) throw new Error("INSUFFICIENT_STOCK_TRANSACTION_NOT_ATOMIC");

        await products.add({ id: productId, name: "Tenant B item", category: "test", price: 20, stock: 8, features: [] }, tenantB, "integration-actor");
        if ((await products.findById(productId, tenantA))?.stock !== 2 || (await products.findById(productId, tenantB))?.stock !== 8) {
            throw new Error("OVERLAPPING_PRODUCT_IDS_CROSSED_TENANTS");
        }
        const tenantAHistory = await products.getStockMovements(productId, tenantA, 10);
        const tenantBHistory = await products.getStockMovements(productId, tenantB, 10);
        if (tenantAHistory.length !== 2 || tenantBHistory.length !== 1 || tenantBHistory[0].tenantId !== tenantB) {
            throw new Error("STOCK_LEDGER_CROSSED_TENANTS");
        }

        let directStockUpdateRejected = false;
        try {
            await products.update(productId, { stock: 99 }, tenantA);
        } catch (error) {
            directStockUpdateRejected = error instanceof Error && error.message === "USE_STOCK_MOVEMENT_ENDPOINT";
        }
        if (!directStockUpdateRejected) throw new Error("DIRECT_STOCK_UPDATE_BYPASSED_LEDGER");

        console.log("POSTGRES INTEGRATION TEST: PASS");
    } finally {
        try {
            if (apiServer) {
                await new Promise<void>((resolve, reject) => {
                    apiServer!.close(error => error ? reject(error) : resolve());
                });
            }
            if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
            else process.env.JWT_SECRET = previousJwtSecret;
            if (previousLearningPersistence === undefined) delete process.env.GHALAM_LEARNING_PERSISTENCE;
            else process.env.GHALAM_LEARNING_PERSISTENCE = previousLearningPersistence;
            await closeSharedDatabase();
            if (migrated) {
                await database.transaction(async client => {
                    const tenants = [tenantA, tenantB];
                    await client.query("DELETE FROM sales_orders WHERE tenant_id = ANY($1::text[])", [tenants]);
                    await client.query("DELETE FROM stock_movements WHERE tenant_id = ANY($1::text[])", [tenants]);
                    await client.query("DELETE FROM products WHERE tenant_id = ANY($1::text[])", [tenants]);
                    await client.query("DELETE FROM tenant_registry WHERE tenant_id = ANY($1::text[])", [tenants]);
                });
            }
        } finally {
            await database.close();
        }
    }
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

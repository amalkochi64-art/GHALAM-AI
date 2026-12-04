import { createTenantContext } from "./core/tenant/tenant-context";
import { ProductService } from "./core/product/service/product-service";
import { AIBrain } from "./core/brain/ai-brain";
import { KnowledgeEngine } from "./core/knowledge/knowledge-engine";
import { ApprovalEngine } from "./core/admin/approval/approval-engine";
import { GhalamRuntime } from "./core/runtime/ghalam-runtime";
import { AIOrchestrator } from "./core/orchestrator/ai-orchestrator";
import { RAGEngine } from "./core/rag/engine/rag-engine";

async function run(): Promise<void> {

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error("ASSERTION FAILED: " + message);
    }

    console.log("PASS:", message);
}

console.log("");
console.log("============================================================");
console.log(" GHALAM-AI FINAL SYSTEM TEST");
console.log("============================================================");

const products = new ProductService();

const initialProducts = await products.getProducts("GHALAM-001");

assert(
    initialProducts.length >= 2,
    "Product repository contains initial products"
);

const chairResults = await products.searchProducts("صندلی", "GHALAM-001");

assert(
    chairResults.length > 0,
    "Product search finds office chair"
);

const brain = new AIBrain();

const brainResult = brain.process(
    "GHALAM-001",
    "customer-001",
"قیمت میز مدیریت چنده؟",
    createTenantContext(
        "GHALAM-001",
        "customer-001"
    )
);

assert(
    brainResult !== undefined,
    "AI Brain processes customer message"
);

const knowledge = new KnowledgeEngine();

const knowledgeResult = knowledge.add({
    tenantId: "GHALAM-001",
    id: "final-kb-001",
    category: "product",
    title: "میز مدیریت",
    content: "میز مدیریت اداری"
});

assert(
    knowledgeResult !== undefined,
    "Knowledge engine accepts knowledge"
);

const approval = new ApprovalEngine();

const approvalResult = await approval.request(
    "GHALAM-001",
    "FINALIZATION_TEST"
);
const otherTenantApproval = await approval.request("TENANT-B", "OTHER_ACTION");
assert((await approval.list("GHALAM-001")).length === 1, "Approval list is scoped to tenant");
assert(await approval.approve("GHALAM-001", otherTenantApproval.id, "admin-test") === undefined, "Cross-tenant approval is rejected");
assert((await approval.list("TENANT-B")).length === 1, "Other tenant approval remains isolated");

assert(
    approvalResult !== undefined,
    "Approval engine processes request"
);

const rag = new RAGEngine();

await rag.addKnowledge(
    "GHALAM-001",
    "final-product-001",
    "صندلی مدیریتی چرمی با طراحی لوکس"
);

const ragResult = await rag.ask(
    "GHALAM-001",
    "صندلی مدیریتی"
);

assert(
    ragResult !== undefined,
    "RAG engine retrieves product knowledge"
);

const runtime = new GhalamRuntime();

const runtimeStart = runtime.start(
    "GHALAM_FURNITURE_001",
    "مبلمان قلم",
    "tenant-001"
);

assert(
    runtimeStart.status === "ONLINE",
    "GhalamRuntime starts successfully"
);

const runtimeMessage = runtime.message(
    "tenant-001",
    "customer-001",
    "قیمت میز مدیریت"
);

assert(
    runtimeMessage !== undefined,
    "GhalamRuntime processes customer message"
);

const orchestrator = new AIOrchestrator();

const orchestration = await orchestrator.process({
    intent: "sales",
    tenantId: "GHALAM-001",
    tenantContext: createTenantContext(
        "GHALAM-001",
        "customer-001"
    ),
    data: {
        tenantId: "GHALAM-001",
        tenantContext: createTenantContext(
            "GHALAM-001",
            "customer-001"
        ),
        customerId: "customer-001",
        products: ["میز مدیریت"],
        amount: 50000000
    }
});

assert(
    orchestration !== undefined,
    "AI Orchestrator processes sales request"
);

/*
 * ============================================================
 * PHASE 28.2E.3
 * REAL PRODUCT -> SALES E2E
 * ============================================================
 */

const salesOrchestration =
    new AIOrchestrator();

const salesResult =
    await salesOrchestration.process({
    intent: "START_SALES",
    tenantId: "GHALAM-001",
    tenantContext: createTenantContext(
        "GHALAM-001",
        "customer-e2e-001"
    ),

        data: {
            tenantId: "GHALAM-001",
            tenantContext: createTenantContext(
                "GHALAM-001",
                "customer-e2e-001"
            ),
            customerId: "customer-e2e-001",

            message:
"مدیریت"

        }

    });

assert(
    salesResult !== undefined,
    "START_SALES reaches SalesExecutor"
);

/*
 * Runtime/type guard:
 * only the SalesExecutor result contains products.
 */
if (
    !("products" in salesResult) ||
    !("lead" in salesResult)
) {
    throw new Error(
        "ASSERTION FAILED: START_SALES did not return SalesExecutionResult"
    );
}

const salesFlow = salesResult;

assert(
    salesFlow.action === "START_SALES",
    "SalesExecutor returns START_SALES action"
);

assert(
    Array.isArray(salesFlow.products) &&
    salesFlow.products.length > 0,
    "Sales flow receives real products from ProductService"
);

assert(
    salesFlow.products[0].id === "desk-001",
    "Sales flow receives canonical management desk"
);

assert(
    salesFlow.lead !== undefined,
    "SalesExecutor creates SalesPipeline lead"
);

if (salesFlow.lead === undefined) {
    throw new Error(
        "ASSERTION FAILED: SalesPipeline lead was not created"
    );
}

assert(
    salesFlow.lead.customerId === "customer-e2e-001",
    "SalesPipeline lead preserves customer identity"
);

assert(
    salesFlow.lead.stage === "new",
    "SalesPipeline lead starts at new stage"
);

assert(
    salesFlow.lead.value === salesFlow.products[0].price,
    "SalesPipeline lead value comes from real product price"
);

assert(
    salesFlow.lead.createdAt instanceof Date,
    "SalesPipeline lead contains runtime creation timestamp"
);

console.log("");
console.log("============================================================");
console.log(" PRODUCT -> SALES E2E: PASS");
console.log("============================================================");

console.log("");
console.log("============================================================");
console.log(" FINAL SYSTEM TEST: PASS");
console.log("============================================================");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

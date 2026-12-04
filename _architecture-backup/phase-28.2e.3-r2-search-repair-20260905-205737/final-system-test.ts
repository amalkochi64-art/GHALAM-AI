import { ProductService } from "./core/product/service/product-service";
import { AIBrain } from "./core/brain/ai-brain";
import { KnowledgeEngine } from "./core/knowledge/knowledge-engine";
import { ApprovalEngine } from "./core/admin/approval/approval-engine";
import { GhalamRuntime } from "./core/runtime/ghalam-runtime";
import { AIOrchestrator } from "./core/orchestrator/ai-orchestrator";
import { RAGEngine } from "./core/rag/engine/rag-engine";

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

const initialProducts = products.getProducts();

assert(
    initialProducts.length >= 2,
    "Product repository contains initial products"
);

const chairResults = products.searchProducts("طµظ†ط¯ظ„غŒ");

assert(
    chairResults.length > 0,
    "Product search finds office chair"
);

const brain = new AIBrain();

const brainResult = brain.process(
    "GHALAM-001",
    "customer-001",
    "ظ‚غŒظ…طھ ظ…غŒط² ظ…ط¯غŒط±غŒطھ ع†ظ†ط¯ظ‡طں"
);

assert(
    brainResult !== undefined,
    "AI Brain processes customer message"
);

const knowledge = new KnowledgeEngine();

const knowledgeResult = knowledge.add({
    id: "final-kb-001",
    category: "product",
    title: "ظ…غŒط² ظ…ط¯غŒط±غŒطھ",
    content: "ظ…غŒط² ظ…ط¯غŒط±غŒطھ ط§ط¯ط§ط±غŒ"
});

assert(
    knowledgeResult !== undefined,
    "Knowledge engine accepts knowledge"
);

const approval = new ApprovalEngine();

const approvalResult = approval.request(
    "FINALIZATION_TEST"
);

assert(
    approvalResult !== undefined,
    "Approval engine processes request"
);

const rag = new RAGEngine();

rag.addKnowledge(
    "final-product-001",
    "طµظ†ط¯ظ„غŒ ظ…ط¯غŒط±غŒطھغŒ ع†ط±ظ…غŒ ط¨ط§ ط·ط±ط§ط­غŒ ظ„ظˆع©ط³"
);

const ragResult = rag.ask(
    "طµظ†ط¯ظ„غŒ ظ…ط¯غŒط±غŒطھغŒ"
);

assert(
    ragResult !== undefined,
    "RAG engine retrieves product knowledge"
);

const runtime = new GhalamRuntime();

const runtimeStart = runtime.start(
    "GHALAM_FURNITURE_001",
    "ظ…ط¨ظ„ظ…ط§ظ† ظ‚ظ„ظ…",
    "tenant-001"
);

assert(
    runtimeStart.status === "ONLINE",
    "GhalamRuntime starts successfully"
);

const runtimeMessage = runtime.message(
    "tenant-001",
    "customer-001",
    "ظ‚غŒظ…طھ ظ…غŒط² ظ…ط¯غŒط±غŒطھ"
);

assert(
    runtimeMessage !== undefined,
    "GhalamRuntime processes customer message"
);

const orchestrator = new AIOrchestrator();

const orchestration = orchestrator.process({
    intent: "sales",
    data: {
        customerId: "customer-001",
        products: ["ظ…غŒط² ظ…ط¯غŒط±غŒطھ"],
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
    salesOrchestration.process({

        intent: "START_SALES",

        data: {

            customerId:
                "customer-e2e-001",

            message:
                "قیمت میز مدیریت"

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
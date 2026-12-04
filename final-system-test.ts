import { createTenantContext } from "./core/tenant/tenant-context";
import { ProductService } from "./core/product/service/product-service";
import { ProductRepository } from "./core/product/repository/product-repository";
import { ApplicationContainer } from "./core/container/v2/application-container";
import { SalesPipeline } from "./core/sales/pipeline/sales-pipeline";
import { AIBrain } from "./core/brain/ai-brain";
import { KnowledgeEngine } from "./core/knowledge/knowledge-engine";
import { ApprovalEngine } from "./core/admin/approval/approval-engine";
import { GhalamRuntime } from "./core/runtime/ghalam-runtime";
import { AIOrchestrator } from "./core/orchestrator/ai-orchestrator";
import { RAGEngine } from "./core/rag/engine/rag-engine";

async function run(): Promise<void> {
// This file is an application-level integration test with deterministic fixtures.
// Keep it independent from a developer's or production DATABASE_URL. Database
// persistence is exercised by the dedicated PostgreSQL repository/integration tests.
const originalDatabaseUrl = process.env.DATABASE_URL;
delete process.env.DATABASE_URL;

try {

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

// This is a deterministic application test, not a live-database integration test.
// Use a fresh in-memory repository. ProductRepository seeds its canonical sample
// products outside production, so seed only missing fixtures and validate existing
// records instead of inserting duplicate IDs. This keeps the test stable in both
// production and development NODE_ENV values without changing production defaults.
const products = new ProductService(new ProductRepository());
const testTenantId = "GHALAM-001";

async function ensureTestProduct(fixture: {
    id: string;
    name: string;
    category: string;
    price: number;
    stock: number;
    isSample: boolean;
    features: string[];
}): Promise<void> {
    const existing = await products.getProduct(fixture.id, testTenantId);
    if (existing) {
        const matchesFixture =
            existing.name === fixture.name &&
            existing.category === fixture.category &&
            existing.price === fixture.price;
        if (!matchesFixture) {
            throw new Error(`PRODUCT_TEST_FIXTURE_MISMATCH: ${fixture.id}`);
        }
        return;
    }
    await products.create(fixture, testTenantId, "final-system-test");
}

await ensureTestProduct({
    id: "chair-001",
    name: "صندلی مدیریتی چرمی",
    category: "office-chair",
    price: 8500000,
    stock: 12,
    isSample: true,
    features: ["پشتی بلند", "روکش چرم", "تنظیم ارتفاع"]
});

await ensureTestProduct({
    id: "desk-001",
    name: "میز مدیریت کلاسیک",
    category: "management-desk",
    price: 25000000,
    stock: 5,
    isSample: true,
    features: ["صفحه MDF", "طراحی لوکس", "کشوی قفل‌دار"]
});

const salesPipeline = new SalesPipeline({ persistence: "memory" });
const testContainer = new ApplicationContainer({
    productService: products,
    salesPipeline
});

const initialProducts = await products.getProducts("GHALAM-001");

assert(
    initialProducts.length >= 2,
    "Product repository contains canonical test products"
);

const chairResults = await products.searchProducts("صندلی", "GHALAM-001");

assert(
    chairResults.length > 0,
    "Product search finds office chair"
);

const brain = new AIBrain();

const brainResult = await brain.process(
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

const orchestrator = new AIOrchestrator(testContainer);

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
    new AIOrchestrator(testContainer);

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
} finally {
    if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
    } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
    }
}
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

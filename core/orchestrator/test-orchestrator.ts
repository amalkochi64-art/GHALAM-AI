import { createTenantContext } from "../tenant/tenant-context";
import { AIOrchestrator } from "./ai-orchestrator";
import { ApplicationContainer } from "../container/v2/application-container";
import { ProductService } from "../product/service/product-service";
import { ProductRepository } from "../product/repository/product-repository";
import { SalesPipeline } from "../sales/pipeline/sales-pipeline";

const TEST_TENANT_ID = "ghalam-orchestrator-test-tenant";
const TEST_USER_ID = "orchestrator-test-user";

async function run(): Promise<void> {
    // Isolate this orchestration test from a developer's live PostgreSQL database.
    const testProductService = new ProductService(new ProductRepository());
    const existingDesk = await testProductService.getProduct("desk-001", TEST_TENANT_ID);

    // ProductRepository disables sample defaults in production; seed this test fixture explicitly.
    if (!existingDesk) {
        await testProductService.create({
            id: "desk-001",
            name: "میز مدیریت کلاسیک",
            category: "management-desk",
            price: 25000000,
            stock: 5,
            isSample: true,
            features: ["صفحه MDF", "طراحی لوکس", "کشوی قفل‌دار"]
        }, TEST_TENANT_ID, "orchestrator-test");
    }

    const container = new ApplicationContainer({
        productService: testProductService,
        salesPipeline: new SalesPipeline({ persistence: "memory" })
    });
    const orchestrator = new AIOrchestrator(container);

    // The intent is explicit here: Brain/provider and conversation persistence have their own tests.
    const result = await orchestrator.execute("START_SALES", {
        tenantId: TEST_TENANT_ID,
        tenantContext: createTenantContext(TEST_TENANT_ID, TEST_USER_ID),
        userId: TEST_USER_ID,
        message: "قیمت میز مدیریت چنده؟"
    });

    console.log("ORCHESTRATOR TEST");
    console.log(result);

    if (!("action" in result) || result.action !== "START_SALES") {
        throw new Error("Orchestrator did not start sales for a price inquiry");
    }

    if (!("products" in result) || !Array.isArray(result.products) || result.products.length === 0) {
        throw new Error("Orchestrator did not return products from the isolated ProductService fixture");
    }

    if (result.products[0].id !== "desk-001") {
        throw new Error("Orchestrator did not recommend the management desk");
    }

    const leads = await container.salesPipeline.list(TEST_TENANT_ID);
    if (leads.length !== 1 || leads[0].tenantId !== TEST_TENANT_ID) {
        throw new Error("Orchestrator did not create exactly one tenant-scoped in-memory sales lead");
    }

    console.log("ORCHESTRATOR TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

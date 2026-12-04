import { createTenantContext } from "../tenant/tenant-context";
import { AIKernel } from "../kernel/ai-kernel";

const kernel = new AIKernel();

const result = kernel.run({
    tenantId: "GHALAM-001",
    tenantContext: createTenantContext(
        "GHALAM-001",
        "001"
    ),
    userId: "001",
    message: "قیمت میز مدیریت چنده؟"
});

console.log("ORCHESTRATOR TEST");
console.log(result);

if (!("action" in result) || result.action !== "START_SALES") {
    throw new Error("Orchestrator did not start sales for a price inquiry");
}

if (
    !("products" in result) ||
    !Array.isArray(result.products) ||
    result.products.length === 0
) {
    throw new Error("Orchestrator did not return products from ProductService");
}

if (result.products[0].id !== "desk-001") {
    throw new Error("Orchestrator did not recommend the management desk");
}

console.log("ORCHESTRATOR TEST: PASS");

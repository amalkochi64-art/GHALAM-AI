import {
    createTenantContext,
    assertTenantContext
} from "./tenant-context";
import { ProductService } from "../product/service/product-service";
import { SalesPipeline } from "../sales/pipeline/sales-pipeline";

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error("FAIL: " + message);
    }
}

const tenantA = "tenant-a";
const tenantB = "tenant-b";
const contextA = createTenantContext(tenantA, "identity-001");

assert(contextA.tenantId === tenantA, "Tenant context preserves tenant-a");
assertTenantContext(contextA, tenantA);

let contextViolationDetected = false;
try {
    assertTenantContext(contextA, tenantB);
} catch {
    contextViolationDetected = true;
}
assert(contextViolationDetected, "Mismatched tenant context is rejected");

const products = new ProductService();
products.create({
    id: "overlapping-product-id",
    name: "Tenant Alpha Chair",
    category: "chair",
    price: 100,
    stock: 2,
    features: []
}, tenantA);
products.create({
    id: "overlapping-product-id",
    name: "Tenant Beta Desk",
    category: "desk",
    price: 900,
    stock: 7,
    features: []
}, tenantB);

assert(
    products.getProduct("overlapping-product-id", tenantA)?.name ===
        "Tenant Alpha Chair",
    "Product lookup returns tenant-a data"
);
assert(
    products.getProduct("overlapping-product-id", tenantB)?.name ===
        "Tenant Beta Desk",
    "Overlapping product IDs remain tenant-scoped"
);
assert(
    products.searchProducts("Alpha", tenantB).length === 0,
    "Product search cannot return another tenant's data"
);

products.updateProduct(
    "overlapping-product-id",
    { price: 125 },
    tenantA
);
assert(
    products.getProduct("overlapping-product-id", tenantB)?.price === 900,
    "Product update cannot change another tenant's data"
);

products.deleteProduct("overlapping-product-id", tenantB);
assert(
    products.getProduct("overlapping-product-id", tenantA) !== undefined,
    "Product deletion cannot remove another tenant's data"
);

let missingProductTenantRejected = false;
try {
    products.getProducts(undefined as unknown as string);
} catch {
    missingProductTenantRejected = true;
}
assert(
    missingProductTenantRejected,
    "Product access rejects a missing tenant instead of using a default"
);

const sales = new SalesPipeline();
let missingLeadTenantRejected = false;
try {
    sales.create({
        tenantId: undefined as unknown as string,
        id: "missing-tenant-lead",
        customerId: "customer-x",
        stage: "new",
        value: 1,
        createdAt: new Date()
    });
} catch {
    missingLeadTenantRejected = true;
}
assert(
    missingLeadTenantRejected,
    "Lead creation rejects a missing tenant instead of using a default"
);
sales.create({
    tenantId: tenantA,
    id: "overlapping-lead-id",
    customerId: "customer-a",
    stage: "new",
    value: 100,
    createdAt: new Date()
});
sales.create({
    tenantId: tenantB,
    id: "overlapping-lead-id",
    customerId: "customer-b",
    stage: "new",
    value: 900,
    createdAt: new Date()
});

assert(
    sales.list(tenantA)[0]?.customerId === "customer-a",
    "Lead list returns tenant-a data"
);
assert(
    sales.list(tenantB)[0]?.customerId === "customer-b",
    "Overlapping lead IDs remain tenant-scoped"
);

sales.move("overlapping-lead-id", "qualified", tenantA);
assert(
    sales.list(tenantA)[0]?.stage === "qualified",
    "Lead stage updates within its tenant"
);
assert(
    sales.list(tenantB)[0]?.stage === "new",
    "Lead update cannot change another tenant's data"
);

let missingSalesTenantRejected = false;
try {
    sales.list(undefined as unknown as string);
} catch {
    missingSalesTenantRejected = true;
}
assert(
    missingSalesTenantRejected,
    "Lead access rejects a missing tenant instead of using a default"
);

console.log("TENANT ISOLATION TEST: PASS");
import { assertValidProduct, Product } from "./core/product/models/product-model";
import { ProductRankingEngine } from "./core/product/ranking/product-ranking-engine";
import { ProductService } from "./core/product/service/product-service";
import { ProductRepository } from "./core/product/repository/product-repository";

async function run(): Promise<void> {
const testTenantId = "product-test-tenant";
const service = new ProductService(new ProductRepository());

console.log("PRODUCT TEST START");

let fractionalStockRejected = false;
try {
    assertValidProduct({ id: "invalid-stock", name: "Invalid", category: "test", price: 1, stock: 1.5, features: [] });
} catch {
    fractionalStockRejected = true;
}
if (!fractionalStockRejected) throw new Error("Product validation accepted fractional inventory stock");
let oversizedStockRejected = false;
try {
    assertValidProduct({ id: "oversized-stock", name: "Invalid", category: "test", price: 1, stock: 2_147_483_648, features: [] });
} catch {
    oversizedStockRejected = true;
}
if (!oversizedStockRejected) throw new Error("Product validation accepted stock outside PostgreSQL integer range");

const products = await service.getProducts(testTenantId);

if (products.length < 2) {
    throw new Error("Canonical product catalog is incomplete");
}

const chair = await service.searchProducts("صندلی", testTenantId);
const desk = await service.searchProducts("میز", testTenantId);

if (chair.length === 0) {
    throw new Error("Office chair was not found in product catalog");
}

if (desk.length === 0) {
    throw new Error("Management desk was not found in product catalog");
}

if (desk[0].id !== "desk-001") {
    throw new Error("Canonical management desk id mismatch");
}

const managementResults = await service.recommendProducts("مدیریت", {}, testTenantId);

if (managementResults[0]?.id !== "desk-001") {
    throw new Error("Exact management term should rank before a suffix match");
}

const ranking = new ProductRankingEngine();
const partialMatch: Product = {
    id: "partial-match",
    name: "Managementchairs chair",
    category: "office-chair",
    price: 10,
    stock: 5,
    features: []
};
const exactMatch: Product = {
    id: "exact-match",
    name: "Management desk",
    category: "office-furniture",
    price: 5,
    stock: 0,
    features: []
};
const relevanceResults = ranking.rank(
    [partialMatch, exactMatch],
    "management"
);

if (relevanceResults[0].id !== "exact-match") {
    throw new Error("Exact text relevance must outrank a prefix match");
}

const sparseFirst: Product = {
    id: "sparse-first",
    name: "Standard widget",
    category: "tools",
    price: 1,
    stock: 0,
    features: []
};
const sparseAvailable: Product = {
    id: "sparse-available",
    name: "Standard widget",
    category: "tools",
    price: 1,
    stock: 4,
    features: []
};
const sparseResults = ranking.rank(
    [sparseFirst, sparseAvailable],
    "standard widget"
);

if (sparseResults[0].id !== "sparse-available") {
    throw new Error("Missing ranking metadata must fall back safely to stock");
}

console.log("PRODUCT TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

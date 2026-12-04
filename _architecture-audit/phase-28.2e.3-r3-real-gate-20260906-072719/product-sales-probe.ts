import { ProductRepository } from "../../core/product/repository/product-repository";
import { ProductSearchEngine } from "../../core/product/search/product-search-engine";
import { ProductService } from "../../core/product/service/product-service";

const repository = new ProductRepository();
const search = new ProductSearchEngine(repository);
const service = new ProductService();

function ids(products: any[]) {
    return products.map(x => x.id);
}

const q1 = repository.search("office chair");
const q2 = repository.search("office-chair");
const q3 = repository.search("صندلی");
const q4 = repository.search("مدیریتی");

console.log("office chair:", JSON.stringify(ids(q1)));
console.log("office-chair:", JSON.stringify(ids(q2)));
console.log("صندلی:", JSON.stringify(ids(q3)));
console.log("مدیریتی:", JSON.stringify(ids(q4)));

if (q2.length !== 1 || q2[0].id !== "chair-001") {
    throw new Error("CANONICAL SEARCH FAILED: office-chair must return chair-001");
}

if (q3.length !== 1 || q3[0].id !== "chair-001") {
    throw new Error("PERSIAN SEARCH FAILED: صندلی must return chair-001");
}

if (q4.length !== 1 || q4[0].id !== "chair-001") {
    throw new Error("PERSIAN SEARCH FAILED: مدیریتی must return chair-001");
}

const s2 = search.search("office-chair");

if (s2.length !== 1 || s2[0].id !== "chair-001") {
    throw new Error("SEARCH ENGINE FAILED: office-chair must return chair-001");
}

const p2 = service.searchProducts("office-chair");

if (p2.length !== 1 || p2[0].id !== "chair-001") {
    throw new Error("PRODUCT SERVICE SEARCH FAILED: office-chair must return chair-001");
}

const recommendations = service.recommendProducts(
    "مدیریت",
    {
        category: "management-desk"
    }
);

console.log(
    "management recommendation:",
    JSON.stringify(
        recommendations.map(x => ({
            id: x.id,
            price: x.price,
            stock: x.stock
        }))
    )
);

if (
    recommendations.length !== 1 ||
    recommendations[0].id !== "desk-001"
) {
    throw new Error(
        "PRODUCT PIPELINE FAILED: management recommendation must return desk-001"
    );
}

console.log("DIRECT PRODUCT PIPELINE: PASS");
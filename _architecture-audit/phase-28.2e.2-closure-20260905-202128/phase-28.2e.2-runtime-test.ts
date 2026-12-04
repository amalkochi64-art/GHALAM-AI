import { ProductService } from "C:/ayob/Projects/GHALAM-AI/core/product/service/product-service";
import { ProductFilterEngine } from "C:/ayob/Projects/GHALAM-AI/core/product/filter/product-filter-engine";
import { ProductRankingEngine } from "C:/ayob/Projects/GHALAM-AI/core/product/ranking/product-ranking-engine";
import { ProductRecommendationEngine } from "C:/ayob/Projects/GHALAM-AI/core/product/recommendation/product-recommendation-engine";

function assert(
    condition: boolean,
    message: string
): void {

    if (!condition) {
        throw new Error(
            "ASSERTION FAILED: " + message
        );
    }

    console.log(
        "PASS:",
        message
    );
}

console.log("");
console.log("============================================================");
console.log("PHASE 28.2E.2 FINAL RUNTIME TEST");
console.log("============================================================");

const service =
    new ProductService();

const all =
    service.getProducts();

assert(
    all.length >= 2,
    "Repository provides initial products"
);

const search =
    service.searchProducts("مدیریت");

assert(
    search.length >= 2,
    "Search discovers management products"
);

const filter =
    new ProductFilterEngine();

const filtered =
    filter.filter(
        [...search],
        {
            category: "management-desk"
        }
    );

assert(
    filtered.length === 1,
    "Filter selects management desk"
);

assert(
    filtered[0].id === "desk-001",
    "Filter returns canonical desk"
);

const ranking =
    new ProductRankingEngine();

const rankingInput = [
    {
        id: "low",
        name: "Low",
        category: "office-chair",
        price: 100,
        stock: 1,
        features: []
    },
    {
        id: "high",
        name: "High",
        category: "office-chair",
        price: 1000,
        stock: 10,
        features: []
    }
];

const ranked =
    ranking.rank(
        [...rankingInput]
    );

assert(
    ranked[0].id === "high",
    "Ranking produces expected order"
);

const recommendation =
    new ProductRecommendationEngine();

const recommendations =
    recommendation.recommend(
        [
            ...ranked,
            {
                id: "third",
                name: "Third",
                category: "office-chair",
                price: 1,
                stock: 1,
                features: []
            },
            {
                id: "fourth",
                name: "Fourth",
                category: "office-chair",
                price: 1,
                stock: 1,
                features: []
            },
            {
                id: "fifth",
                name: "Fifth",
                category: "office-chair",
                price: 1,
                stock: 1,
                features: []
            },
            {
                id: "sixth",
                name: "Sixth",
                category: "office-chair",
                price: 1,
                stock: 1,
                features: []
            }
        ]
    );

assert(
    recommendations.length === 5,
    "Recommendation caps result at five"
);

assert(
    recommendations[0].id === "high",
    "Recommendation preserves ranking order"
);

const pipeline =
    service.recommendProducts(
        "مدیریت",
        {
            category: "management-desk"
        }
    );

assert(
    pipeline.length === 1,
    "ProductService executes full pipeline"
);

assert(
    pipeline[0].id === "desk-001",
    "Full pipeline returns canonical product"
);

console.log("");
console.log("============================================================");
console.log("PHASE 28.2E.2 FINAL RUNTIME TEST: PASS");
console.log("============================================================");

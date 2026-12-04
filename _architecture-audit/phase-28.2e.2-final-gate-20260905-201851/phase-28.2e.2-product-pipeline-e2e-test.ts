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
console.log("PHASE 28.2E.2 PRODUCT PIPELINE E2E");
console.log("============================================================");

const service =
    new ProductService();

const all =
    service.getProducts();

assert(
    all.length >= 2,
    "Repository provides initial products"
);

const searchResult =
    service.searchProducts("مدیریت");

assert(
    searchResult.length >= 2,
    "SearchEngine discovers management products"
);

const filterEngine =
    new ProductFilterEngine();

const filtered =
    filterEngine.filter(
        [...searchResult],
        {
            category: "management-desk"
        }
    );

assert(
    filtered.length === 1,
    "FilterEngine removes non-matching category"
);

assert(
    filtered[0].category === "management-desk",
    "Filtered result matches requested category"
);

const rankingEngine =
    new ProductRankingEngine();

const rankingInput = [
    {
        id: "rank-low",
        name: "Low Rank Product",
        category: "office-chair",
        price: 100,
        stock: 1,
        features: []
    },
    {
        id: "rank-high",
        name: "High Rank Product",
        category: "office-chair",
        price: 1000,
        stock: 10,
        features: []
    }
];

const ranked =
    rankingEngine.rank(
        [...rankingInput]
    );

assert(
    ranked[0].id === "rank-high",
    "RankingEngine orders candidates by ranking score"
);

const recommendationEngine =
    new ProductRecommendationEngine();

const recommendationInput = [
    ...ranked,
    {
        id: "rank-third",
        name: "Third Product",
        category: "office-chair",
        price: 1,
        stock: 1,
        features: []
    },
    {
        id: "rank-fourth",
        name: "Fourth Product",
        category: "office-chair",
        price: 1,
        stock: 1,
        features: []
    },
    {
        id: "rank-fifth",
        name: "Fifth Product",
        category: "office-chair",
        price: 1,
        stock: 1,
        features: []
    },
    {
        id: "rank-sixth",
        name: "Sixth Product",
        category: "office-chair",
        price: 1,
        stock: 1,
        features: []
    }
];

const recommendations =
    recommendationEngine.recommend(
        [...recommendationInput]
    );

assert(
    recommendations.length === 5,
    "RecommendationEngine limits recommendations to five"
);

assert(
    recommendations[0].id === "rank-high",
    "RecommendationEngine preserves ranked order"
);

assert(
    recommendations[4].id === "rank-fifth",
    "RecommendationEngine returns first five ranked candidates"
);

const servicePipeline =
    service.recommendProducts(
        "مدیریت",
        {
            category: "management-desk"
        }
    );

assert(
    servicePipeline.length === 1,
    "ProductService executes Search -> Filter -> Rank -> Recommendation"
);

assert(
    servicePipeline[0].category === "management-desk",
    "Integrated pipeline preserves filter contract"
);

assert(
    servicePipeline[0].id === "desk-001",
    "Integrated pipeline returns canonical management desk"
);

const pipelineInputSnapshot =
    service.getProducts().map(
        (product) => product.id
    );

service.recommendProducts(
    "مدیریت",
    {
        category: "management-desk"
    }
);

const pipelineOutputSnapshot =
    service.getProducts().map(
        (product) => product.id
    );

assert(
    JSON.stringify(pipelineInputSnapshot) ===
    JSON.stringify(pipelineOutputSnapshot),
    "Integrated pipeline does not mutate repository order"
);

console.log("");
console.log("============================================================");
console.log("PHASE 28.2E.2 PRODUCT PIPELINE E2E: PASS");
console.log("============================================================");

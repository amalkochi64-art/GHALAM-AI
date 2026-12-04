import { ProductFilterEngine } from "../../../core/product/filter/product-filter-engine";
import { Product } from "../../../core/product/models/product-model";

const products: Product[] = [
    {
        id: "P1",
        name: "Executive Office Chair",
        category: "office-chair",
        price: 1000,
        stock: 10,
        features: ["ergonomic", "leather"],
        tags: ["office", "executive"],
        brand: "GHALAM"
    },
    {
        id: "P2",
        name: "Basic Office Chair",
        category: "office-chair",
        price: 500,
        stock: 0,
        features: ["fabric"],
        tags: ["office"],
        brand: "OTHER"
    },
    {
        id: "P3",
        name: "Office Desk",
        category: "office-desk",
        price: 800,
        stock: 5,
        features: ["wood"],
        tags: ["office"],
        brand: "GHALAM"
    }
];

const engine = new ProductFilterEngine();

const categoryResult =
    engine.filter(products, {
        category: "OFFICE-CHAIR"
    });

if (
    categoryResult.length !== 2 ||
    categoryResult.some(
        (product) => product.category !== "office-chair"
    )
) {
    throw new Error("CATEGORY FILTER FAILED");
}

const stockResult =
    engine.filter(products, {
        inStock: true
    });

if (
    stockResult.length !== 2 ||
    stockResult.some(
        (product) => product.stock <= 0
    )
) {
    throw new Error("IN-STOCK FILTER FAILED");
}

const priceResult =
    engine.filter(products, {
        minPrice: 800,
        maxPrice: 1000
    });

if (
    priceResult.length !== 2
) {
    throw new Error("PRICE FILTER FAILED");
}

const tagResult =
    engine.filter(products, {
        tags: ["EXECUTIVE"]
    });

if (
    tagResult.length !== 1 ||
    tagResult[0].id !== "P1"
) {
    throw new Error("TAG FILTER FAILED");
}

const featureResult =
    engine.filter(products, {
        features: ["LEATHER"]
    });

if (
    featureResult.length !== 1 ||
    featureResult[0].id !== "P1"
) {
    throw new Error("FEATURE FILTER FAILED");
}

const searchResult =
    engine.filter(products, {
        search: "executive office"
    });

if (
    searchResult.length !== 1 ||
    searchResult[0].id !== "P1"
) {
    throw new Error("SEARCH FILTER FAILED");
}

console.log("PRODUCT FILTER BEHAVIOR: PASS");
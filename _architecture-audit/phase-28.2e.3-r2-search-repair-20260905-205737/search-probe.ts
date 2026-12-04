import { ProductRepository } from "../../core/product/repository/product-repository";
import { ProductSearchEngine } from "../../core/product/search/product-search-engine";
import { ProductService } from "../../core/product/service/product-service";

const repository = new ProductRepository();
const searchEngine = new ProductSearchEngine(repository);
const productService = new ProductService();

const queries = [
    "office chair",
    "office-chair",
    "صندلی",
    "مدیریتی"
];

for (const query of queries) {

    const repositoryResult = repository.search(query);
    const searchResult = searchEngine.search(query);
    const serviceResult = productService.searchProducts(query);

    console.log("");
    console.log("QUERY:", JSON.stringify(query));
    console.log(
        "REPOSITORY:",
        JSON.stringify(repositoryResult.map(x => ({
            id: x.id,
            name: x.name,
            category: x.category
        })))
    );
    console.log(
        "SEARCH ENGINE:",
        JSON.stringify(searchResult.map(x => ({
            id: x.id,
            name: x.name,
            category: x.category
        })))
    );
    console.log(
        "PRODUCT SERVICE:",
        JSON.stringify(serviceResult.map(x => ({
            id: x.id,
            name: x.name,
            category: x.category
        })))
    );
}

const management = productService.recommendProducts(
    "مدیریت",
    {
        category: "management-desk"
    }
);

console.log("");
console.log(
    "MANAGEMENT RECOMMENDATION:",
    JSON.stringify(
        management.map(x => ({
            id: x.id,
            name: x.name,
            category: x.category,
            price: x.price,
            stock: x.stock
        }))
    )
);
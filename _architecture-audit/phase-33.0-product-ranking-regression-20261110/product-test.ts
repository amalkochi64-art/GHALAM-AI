import { ProductService } from "./core/product/service/product-service";

const service = new ProductService();

console.log("PRODUCT TEST START");

const products = service.getProducts();

if (products.length < 2) {
    throw new Error("Canonical product catalog is incomplete");
}

const chair = service.searchProducts("صندلی");
const desk = service.searchProducts("میز");

if (chair.length === 0) {
    throw new Error("Office chair was not found in product catalog");
}

if (desk.length === 0) {
    throw new Error("Management desk was not found in product catalog");
}

if (desk[0].id !== "desk-001") {
    throw new Error("Canonical management desk id mismatch");
}

console.log(products);
console.log(chair);
console.log(desk);
console.log("PRODUCT TEST: PASS");

import { ProductRepository } from "../repository/product-repository";

export class ProductSearchEngine {
    constructor(
        private readonly repository: ProductRepository
    ) {}

    search(keyword: string, tenantId?: string) {
        return this.repository.search(keyword, tenantId);
    }
}
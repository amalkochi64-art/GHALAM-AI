import { Product } from "../models/product-model";
import { ProductRepository } from "../repository/product-repository";
import { ProductSearchEngine } from "../search/product-search-engine";
import {
    ProductFilterCriteria,
    ProductFilterEngine
} from "../filter/product-filter-engine";
import { ProductRankingEngine } from "../ranking/product-ranking-engine";
import { ProductRecommendationEngine } from "../recommendation/product-recommendation-engine";

export class ProductService {
    private readonly repository = new ProductRepository();
    private readonly searchEngine = new ProductSearchEngine(this.repository);
    private readonly filterEngine = new ProductFilterEngine();
    private readonly rankingEngine = new ProductRankingEngine();
    private readonly recommendationEngine = new ProductRecommendationEngine();

    create(product: Product, tenantId?: string) {
        return this.repository.add(product, tenantId);
    }

    getProducts(tenantId?: string) {
        return this.repository.getAll(tenantId);
    }

    getProduct(id: string, tenantId?: string) {
        return this.repository.findById(id, tenantId);
    }

    searchProducts(keyword: string, tenantId?: string) {
        return this.searchEngine.search(keyword, tenantId);
    }

    recommendProducts(
        keyword: string,
        criteria: ProductFilterCriteria = {},
        tenantId?: string
    ): Product[] {
        const searched = this.searchEngine.search(keyword, tenantId);
        const filtered = this.filterEngine.filter([...searched], criteria);
        const ranked = this.rankingEngine.rank([...filtered], keyword);

        return this.recommendationEngine.recommend([...ranked]);
    }

    updateProduct(
        id: string,
        data: Partial<Product>,
        tenantId?: string
    ) {
        return this.repository.update(id, data, tenantId);
    }

    deleteProduct(id: string, tenantId?: string) {
        return this.repository.remove(id, tenantId);
    }
}
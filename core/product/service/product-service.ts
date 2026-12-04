import { Product } from "../models/product-model";
import { ProductRepository } from "../repository/product-repository";
import { ProductFilterCriteria, ProductFilterEngine } from "../filter/product-filter-engine";
import { ProductRankingEngine } from "../ranking/product-ranking-engine";
import { ProductRecommendationEngine } from "../recommendation/product-recommendation-engine";
import { PostgresProductRepository } from "../../database/postgres-product-repository";
import { getSharedDatabase } from "../../database/shared-database";
import { StockMovementResult, StockMovementType } from "../inventory/stock-movement";

const sharedMemoryRepository = new ProductRepository();

export class ProductService {
    private readonly memoryRepository?: ProductRepository;
    private readonly postgresRepository?: PostgresProductRepository;
    private readonly filterEngine = new ProductFilterEngine();
    private readonly rankingEngine = new ProductRankingEngine();
    private readonly recommendationEngine = new ProductRecommendationEngine();

    constructor(repository?: ProductRepository) {
        if (repository) this.memoryRepository = repository;
        else if (process.env.DATABASE_URL) this.postgresRepository = new PostgresProductRepository(getSharedDatabase());
        else this.memoryRepository = sharedMemoryRepository;
    }

    async create(product: Product, tenantId: string, actorId = "system"): Promise<Product> {
        return this.postgresRepository
            ? this.postgresRepository.add(product, tenantId, actorId)
            : this.memoryRepository!.add(product, tenantId, actorId);
    }

    async getProducts(tenantId: string): Promise<Product[]> {
        return this.postgresRepository
            ? this.postgresRepository.getAll(tenantId)
            : this.memoryRepository!.getAll(tenantId);
    }

    async getProduct(id: string, tenantId: string): Promise<Product | undefined> {
        return this.postgresRepository
            ? this.postgresRepository.findById(id, tenantId)
            : this.memoryRepository!.findById(id, tenantId);
    }

    async searchProducts(keyword: string, tenantId: string): Promise<Product[]> {
        return this.postgresRepository
            ? this.postgresRepository.search(keyword, tenantId)
            : this.memoryRepository!.search(keyword, tenantId);
    }

    async recommendProducts(
        keyword: string,
        criteria: ProductFilterCriteria,
        tenantId: string
    ): Promise<Product[]> {
        const searched = await this.searchProducts(keyword, tenantId);
        const filtered = this.filterEngine.filter([...searched], criteria);
        const ranked = this.rankingEngine.rank([...filtered], keyword);
        return this.recommendationEngine.recommend([...ranked]);
    }

    async updateProduct(id: string, data: Partial<Product>, tenantId: string): Promise<Product | null> {
        return this.postgresRepository
            ? this.postgresRepository.update(id, data, tenantId)
            : this.memoryRepository!.update(id, data, tenantId);
    }

    async deleteProduct(id: string, tenantId: string): Promise<boolean> {
        return this.postgresRepository
            ? this.postgresRepository.remove(id, tenantId)
            : this.memoryRepository!.remove(id, tenantId);
    }

    async recordStockMovement(id: string, tenantId: string, actorId: string, type: StockMovementType, quantity: number, reason: string, requestKey: string): Promise<StockMovementResult> {
        const input = { id, tenantId, actorId, type, quantity, reason, requestKey };
        return this.postgresRepository
            ? this.postgresRepository.recordStockMovement(input)
            : this.memoryRepository!.recordStockMovement(input);
    }

    async getStockMovements(id: string, tenantId: string, limit = 100): Promise<StockMovementResult["movement"][]> {
        return this.postgresRepository
            ? this.postgresRepository.getStockMovements(id, tenantId, limit)
            : this.memoryRepository!.getStockMovements(id, tenantId, limit);
    }
}

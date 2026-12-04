import { QueryResultRow } from "pg";
import { assertValidProduct, Product } from "../product/models/product-model";
import { PostgresDatabase } from "./postgres-database";

interface ProductRow extends QueryResultRow {
    payload: Product;
}

export class PostgresProductRepository {
    constructor(private readonly database: PostgresDatabase) {}

    private clone(product: Product): Product {
        return {
            ...product,
            features: [...product.features],
            ...(product.tags && { tags: [...product.tags] })
        };
    }

    private fromRow(row: ProductRow): Product {
        const product = row.payload;
        return this.clone({ ...product, price: Number(product.price), stock: Number(product.stock) });
    }

    async add(product: Product, tenantId: string): Promise<Product> {
        assertValidProduct(product);
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            const result = await client.query<ProductRow>(
                `INSERT INTO products (tenant_id, id, name, category, price, stock, is_sample, payload)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING payload`,
                [tenantId, product.id, product.name, product.category, product.price, product.stock, product.isSample ?? false, JSON.stringify(product)]
            );
            return this.fromRow(result.rows[0]);
        });
    }

    async getAll(tenantId: string): Promise<Product[]> {
        this.requireTenant(tenantId);
        const result = await this.database.query<ProductRow>(
            "SELECT payload FROM products WHERE tenant_id = $1 ORDER BY created_at, id",
            [tenantId]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    async findById(id: string, tenantId: string): Promise<Product | undefined> {
        this.requireTenant(tenantId);
        const result = await this.database.query<ProductRow>(
            "SELECT payload FROM products WHERE tenant_id = $1 AND id = $2",
            [tenantId, id]
        );
        return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
    }

    async search(keyword: string, tenantId: string): Promise<Product[]> {
        this.requireTenant(tenantId);
        const term = keyword.trim();
        if (!term) return this.getAll(tenantId);
        const stopWords = new Set(["قیمت", "چنده", "چقدر", "هست", "است", "خرید", "میخوام", "می‌خوام", "لطفا", "برای", "این", "اون", "یک", "با", "از", "که", "the", "a", "an", "price", "how", "much"]);
        const tokens = term.toLocaleLowerCase().split(/[\s،,؟?!.]+/).filter(token => token.length >= 2 && !stopWords.has(token));
        if (tokens.length === 0) return [];
        const predicates = tokens.map((_, index) => {
            const parameter = `$${index + 2}`;
            return `(name ILIKE ${parameter} OR category ILIKE ${parameter} OR payload->>'brand' ILIKE ${parameter} OR payload->>'description' ILIKE ${parameter} OR payload->>'features' ILIKE ${parameter} OR payload->>'tags' ILIKE ${parameter})`;
        });
        const result = await this.database.query<ProductRow>(
            `SELECT payload FROM products
             WHERE tenant_id = $1 AND (${predicates.join(" OR ")}) ORDER BY created_at, id`,
            [tenantId, ...tokens.map(token => `%${token.replace(/[\\%_]/g, "\\$&")}%`)]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    async update(id: string, data: Partial<Product>, tenantId: string): Promise<Product | null> {
        const current = await this.findById(id, tenantId);
        if (!current) return null;
        const { id: _ignoredId, ...safeData } = data;
        const updated = { ...current, ...safeData, id: current.id };
        assertValidProduct(updated);
        const result = await this.database.query<ProductRow>(
            `UPDATE products SET name = $3, category = $4, price = $5, stock = $6,
             is_sample = $7, payload = $8::jsonb, updated_at = now()
             WHERE tenant_id = $1 AND id = $2 RETURNING payload`,
            [tenantId, id, updated.name, updated.category, updated.price, updated.stock, updated.isSample ?? false, JSON.stringify(updated)]
        );
        return result.rows[0] ? this.fromRow(result.rows[0]) : null;
    }

    async remove(id: string, tenantId: string): Promise<boolean> {
        this.requireTenant(tenantId);
        const result = await this.database.query("DELETE FROM products WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
        return (result.rowCount ?? 0) > 0;
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0 || tenantId.length > 128) {
            throw new Error("TENANT_ID_INVALID");
        }
    }
}

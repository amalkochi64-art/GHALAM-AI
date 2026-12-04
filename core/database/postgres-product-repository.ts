import { QueryResultRow } from "pg";
import { assertValidProduct, Product } from "../product/models/product-model";
import { PostgresDatabase } from "./postgres-database";
import { randomUUID } from "node:crypto";
import { StockMovementResult, StockMovementType, validateStockMovementInput } from "../product/inventory/stock-movement";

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

    async add(product: Product, tenantId: string, actorId = "system"): Promise<Product> {
        assertValidProduct(product);
        if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) throw new Error("ACTOR_ID_INVALID");
        try {
            return await this.database.transaction(async client => {
                await this.database.ensureTenant(client, tenantId);
                const openingStock = product.stock;
                const storedProduct = { ...product, stock: 0 };
                const result = await client.query<ProductRow>(
                    `INSERT INTO products (tenant_id, id, name, category, price, stock, is_sample, payload)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING payload`,
                    [tenantId, product.id, product.name, product.category, product.price, 0, product.isSample ?? false, JSON.stringify(storedProduct)]
                );
                if (openingStock > 0) {
                    return (await this.recordStockMovement({
                        id: product.id, tenantId, actorId, type: "receive", quantity: openingStock,
                        reason: "Opening stock at product creation", requestKey: `opening-${randomUUID()}`
                    })).product;
                }
                return this.fromRow(result.rows[0]);
            });
        } catch (error) {
            // Preserve the repository's stable domain error across memory and PostgreSQL.
            // Only the products composite primary-key conflict is a duplicate product;
            // unrelated unique violations (for example, stock movement idempotency)
            // must retain their original database error.
            if (
                typeof error === "object" && error !== null &&
                "code" in error && error.code === "23505" &&
                "constraint" in error && error.constraint === "products_pkey" &&
                "table" in error && error.table === "products"
            ) {
                throw new Error("PRODUCT_ID_ALREADY_EXISTS");
            }
            throw error;
        }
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
        const normalize = (value: string): string => value
            .toLocaleLowerCase()
            .replace(/\u064A/g, "\u06CC")
            .replace(/\u0643/g, "\u06A9")
            .replace(/\u200C/g, "");
        const stopWords = new Set(["قیمت", "چنده", "چقدر", "هست", "است", "خرید", "میخوام", "می‌خوام", "لطفا", "برای", "این", "اون", "یک", "با", "از", "که", "the", "a", "an", "price", "how", "much"].map(normalize));
        const tokens = normalize(term).split(/[\s،,؟!.]+/).filter(token => token.length >= 2 && !stopWords.has(token));
        if (tokens.length === 0) return [];
        const predicates = tokens.map((_, index) => {
            const parameter = `$${index + 2}`;
            const normalized = (column: string) => `replace(translate(lower(${column}), chr(1610) || chr(1603), chr(1740) || chr(1705)), chr(8204), '')`;
            return `(${normalized("name")} ILIKE ${parameter} OR ${normalized("category")} ILIKE ${parameter} OR ${normalized("payload->>'brand'")} ILIKE ${parameter} OR ${normalized("payload->>'description'")} ILIKE ${parameter} OR ${normalized("payload->>'features'")} ILIKE ${parameter} OR ${normalized("payload->>'tags'")} ILIKE ${parameter})`;
        });
        const result = await this.database.query<ProductRow>(
            `SELECT payload FROM products
             WHERE tenant_id = $1 AND (${predicates.join(" OR ")}) ORDER BY created_at, id`,
            [tenantId, ...tokens.map(token => `%${token.replace(/[\\%_]/g, "\\$&")}%`)]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    async update(id: string, data: Partial<Product>, tenantId: string): Promise<Product | null> {
        this.requireTenant(tenantId);
        if (typeof id !== "string" || !id.trim() || id.length > 128) throw new Error("PRODUCT_ID_INVALID");
        return this.database.transaction(async client => {
            // Lock the tenant-scoped row before reading and merging to prevent lost updates.
            const locked = await client.query<ProductRow>(
                "SELECT payload FROM products WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                [tenantId, id]
            );
            if (!locked.rows[0]) return null;
            const current = this.fromRow(locked.rows[0]);
            const { id: _ignoredId, ...safeData } = data;
            if (Object.prototype.hasOwnProperty.call(safeData, "stock") && safeData.stock !== current.stock) {
                throw new Error("USE_STOCK_MOVEMENT_ENDPOINT");
            }
            const updated = { ...current, ...safeData, id: current.id, stock: current.stock };
            assertValidProduct(updated);
            const result = await client.query<ProductRow>(
                `UPDATE products SET name = $3, category = $4, price = $5, stock = $6,
                 is_sample = $7, payload = $8::jsonb, updated_at = now()
                 WHERE tenant_id = $1 AND id = $2 RETURNING payload`,
                [tenantId, id, updated.name, updated.category, updated.price, updated.stock, updated.isSample ?? false, JSON.stringify(updated)]
            );
            return result.rows[0] ? this.fromRow(result.rows[0]) : null;
        });
    }

    async remove(id: string, tenantId: string): Promise<boolean> {
        this.requireTenant(tenantId);
        try {
            const result = await this.database.query("DELETE FROM products WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
            return (result.rowCount ?? 0) > 0;
        } catch (error) {
            if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") throw new Error("PRODUCT_HAS_STOCK_HISTORY");
            throw error;
        }
    }

    async recordStockMovement(input: { id: string; tenantId: string; actorId: string; type: StockMovementType; quantity: number; reason: string; requestKey: string }): Promise<StockMovementResult> {
        validateStockMovementInput(input.type, input.quantity, input.reason, input.requestKey);
        this.requireTenant(input.tenantId);
        if (!input.actorId?.trim() || input.actorId.length > 128) throw new Error("ACTOR_ID_INVALID");
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, input.tenantId);
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`stock:${input.tenantId}:${input.requestKey}`]);
            const prior = await client.query<{ payload: StockMovementResult }>(
                "SELECT payload FROM stock_movements WHERE tenant_id = $1 AND request_key = $2",
                [input.tenantId, input.requestKey]
            );
            if (prior.rows[0]) {
                const saved = prior.rows[0].payload;
                if (saved.movement.productId !== input.id || saved.movement.type !== input.type || saved.movement.quantity !== input.quantity || saved.movement.reason !== input.reason.trim()) {
                    throw new Error("IDEMPOTENCY_KEY_REUSED");
                }
                return { ...saved, replayed: true };
            }
            const current = await this.findById(input.id, input.tenantId);
            if (!current) throw new Error("PRODUCT_NOT_FOUND");
            const delta = input.type === "receive" ? input.quantity : -input.quantity;
            const updated = await client.query<ProductRow>(
                `UPDATE products SET stock = stock + $3, payload = jsonb_set(payload, '{stock}', to_jsonb((stock + $3)::integer), true), updated_at = now()
                 WHERE tenant_id = $1 AND id = $2 AND stock + $3 >= 0 RETURNING payload`,
                [input.tenantId, input.id, delta]
            );
            if (!updated.rows[0]) throw new Error("INSUFFICIENT_STOCK");
            const product = this.fromRow(updated.rows[0]);
            const stockAfter = product.stock;
            const movement = {
                id: randomUUID(), tenantId: input.tenantId, productId: input.id, actorId: input.actorId,
                type: input.type, quantity: input.quantity, delta, reason: input.reason.trim(),
                requestKey: input.requestKey, stockAfter, createdAt: new Date().toISOString()
            };
            const result: StockMovementResult = { movement, product, replayed: false };
            await client.query(
                `INSERT INTO stock_movements (tenant_id, id, product_id, actor_id, movement_type, quantity, delta, reason, request_key, stock_after, payload, created_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)`,
                [input.tenantId, movement.id, input.id, input.actorId, input.type, input.quantity, delta, movement.reason, input.requestKey, stockAfter, JSON.stringify(result), movement.createdAt]
            );
            return result;
        });
    }

    async getStockMovements(id: string, tenantId: string, limit: number): Promise<StockMovementResult["movement"][]> {
        this.requireTenant(tenantId);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("STOCK_MOVEMENT_LIMIT_INVALID");
        if (!await this.findById(id, tenantId)) throw new Error("PRODUCT_NOT_FOUND");
        const result = await this.database.query<{ payload: StockMovementResult }>(
            "SELECT payload FROM stock_movements WHERE tenant_id = $1 AND product_id = $2 ORDER BY created_at DESC, id DESC LIMIT $3",
            [tenantId, id, limit]
        );
        return result.rows.map(row => row.payload.movement);
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0 || tenantId.length > 128) {
            throw new Error("TENANT_ID_INVALID");
        }
    }
}

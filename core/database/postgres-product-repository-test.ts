import { PostgresProductRepository } from "./postgres-product-repository";
import { PostgresDatabase } from "./postgres-database";
import { Product } from "../product/models/product-model";

const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
const transactionCalls: Array<{ sql: string; values: readonly unknown[] }> = [];
let insertError: unknown;
const product: Product = {
    id: "p-1",
    name: "Desk",
    category: "office",
    price: 10,
    stock: 0,
    features: []
};

const fakeDatabase = {
    query: async (sql: string, values: readonly unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("DELETE FROM products")) return { rows: [], rowCount: 1 };
        if (sql.includes("UPDATE products")) return { rows: [{ payload: product }], rowCount: 1 };
        if (sql.includes("SELECT payload FROM products")) return { rows: [{ payload: product }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
    },
    transaction: async <T>(operation: (client: any) => Promise<T>) => operation({
        query: async (sql: string, values: unknown[] = []) => {
            transactionCalls.push({ sql, values });
            if (sql.includes("INSERT INTO products")) {
                if (insertError) throw insertError;
                return { rows: [{ payload: product }], rowCount: 1 };
            }
            if (sql.includes("SELECT payload FROM products") && sql.includes("FOR UPDATE")) return { rows: [{ payload: product }], rowCount: 1 };
            if (sql.includes("UPDATE products")) return { rows: [{ payload: { ...product, name: values[2] } }], rowCount: 1 };
            return { rows: [], rowCount: 0 };
        }
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("TENANT_ID_INVALID");
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    const repository = new PostgresProductRepository(fakeDatabase);
    await repository.add(product, "tenant-a");

    insertError = Object.assign(new Error("duplicate key value violates unique constraint \"products_pkey\""), {
        code: "23505", constraint: "products_pkey", table: "products"
    });
    let duplicateProductError: unknown;
    try {
        await repository.add({ ...product }, "tenant-a");
    } catch (error) {
        duplicateProductError = error;
    }
    if (!(duplicateProductError instanceof Error) || duplicateProductError.message !== "PRODUCT_ID_ALREADY_EXISTS") {
        throw new Error("PostgreSQL products primary-key conflict was not normalized to PRODUCT_ID_ALREADY_EXISTS");
    }

    const unrelatedUniqueViolation = Object.assign(new Error("stock movement idempotency conflict"), {
        code: "23505", constraint: "stock_movements_tenant_id_request_key_key", table: "stock_movements"
    });
    insertError = unrelatedUniqueViolation;
    let preservedUnrelatedError: unknown;
    try {
        await repository.add({ ...product, id: "p-2" }, "tenant-a");
    } catch (error) {
        preservedUnrelatedError = error;
    }
    if (preservedUnrelatedError !== unrelatedUniqueViolation) {
        throw new Error("Unrelated PostgreSQL unique violation was incorrectly mapped to duplicate product");
    }
    insertError = undefined;

    await repository.getAll("tenant-a");
    await repository.findById("p-1", "tenant-a");
    await repository.search("desk%", "tenant-a");
    await repository.update("p-1", { name: "Updated desk" }, "tenant-a");
    const lockQuery = transactionCalls.find(call => call.sql.includes("FOR UPDATE"));
    const transactionalUpdate = transactionCalls.find(call => call.sql.includes("UPDATE products"));
    if (!lockQuery || lockQuery.values[0] !== "tenant-a" || lockQuery.values[1] !== "p-1") {
        throw new Error("Product update did not lock the tenant-scoped row before merging");
    }
    if (!transactionalUpdate) throw new Error("Product update did not execute inside the transaction");
    let directStockUpdateRejected = false;
    try {
        await repository.update("p-1", { stock: 3 }, "tenant-a");
    } catch (error) {
        directStockUpdateRejected = error instanceof Error && error.message === "USE_STOCK_MOVEMENT_ENDPOINT";
    }
    if (!directStockUpdateRejected) throw new Error("Product repository allowed a stock edit outside the movement ledger");
    await repository.remove("p-1", "tenant-a");

    const scopedCalls = calls.filter(call => call.sql.includes("FROM products") || call.sql.includes("UPDATE products") || call.sql.includes("DELETE FROM products"));
    if (scopedCalls.some(call => !call.sql.includes("tenant_id = $1") || call.values[0] !== "tenant-a")) {
        throw new Error("Persistent product query is missing tenant scoping");
    }
    const search = calls.find(call => call.sql.includes("ILIKE"));
    if (!search || search.values[1] !== "%desk\\%%") {
        throw new Error("Product search did not safely escape SQL wildcard characters");
    }
    let rejectedMissingTenant = false;
    try {
        await repository.getAll("");
    } catch {
        rejectedMissingTenant = true;
    }
    if (!rejectedMissingTenant) throw new Error("Persistent product repository accepted an empty tenant");
    console.log("POSTGRES PRODUCT REPOSITORY TEST: PASS");
}

void run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

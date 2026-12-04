import { PostgresProductRepository } from "./postgres-product-repository";
import { PostgresDatabase } from "./postgres-database";
import { Product } from "../product/models/product-model";

const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
const product: Product = {
    id: "p-1",
    name: "Desk",
    category: "office",
    price: 10,
    stock: 2,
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
        query: async (_sql: string, values: unknown[]) => ({ rows: [{ payload: { ...product, id: values[1] } }], rowCount: 1 })
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("TENANT_ID_INVALID");
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    const repository = new PostgresProductRepository(fakeDatabase);
    await repository.add(product, "tenant-a");
    await repository.getAll("tenant-a");
    await repository.findById("p-1", "tenant-a");
    await repository.search("desk%", "tenant-a");
    await repository.update("p-1", { stock: 3 }, "tenant-a");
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

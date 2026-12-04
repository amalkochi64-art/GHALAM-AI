import { PostgresSemanticSearch } from "./postgres-semantic-search";
import { PostgresDatabase } from "./postgres-database";

const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
const document = { id: "knowledge-1", text: "tenant private product fact" };
const fakeDatabase = {
    transaction: async <T>(operation: (client: any) => Promise<T>) => operation({
        query: async (sql: string, values: unknown[]) => {
            calls.push({ sql, values });
            return { rows: [], rowCount: 1 };
        }
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("TENANT_ID_INVALID");
    },
    query: async (sql: string, values: readonly unknown[] = []) => {
        calls.push({ sql, values });
        return {
            rows: [{ id: "rag-context:knowledge-1", text: document.text, embedding: [1], payload: document }],
            rowCount: 1
        };
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    const search = new PostgresSemanticSearch(fakeDatabase, "rag-context");
    const indexed = await search.index("tenant-a", document.id, document.text);
    if (indexed.tenantId !== "tenant-a") throw new Error("RAG index lost tenant ownership");
    const results = await search.search("tenant-a", "product fact");
    if (results[0]?.document.tenantId !== "tenant-a") throw new Error("Persistent RAG result lost tenant ownership");
    const read = calls.find(call => call.sql.includes("SELECT id, content"));
    if (!read || read.values[0] !== "tenant-a" || read.values[1] !== "rag-context") {
        throw new Error("Persistent RAG query is not scoped by tenant and collection");
    }
    let rejected = false;
    try {
        await search.search("", "anything");
    } catch {
        rejected = true;
    }
    if (!rejected) throw new Error("Persistent RAG accepted missing tenant context");
    console.log("POSTGRES SEMANTIC SEARCH TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

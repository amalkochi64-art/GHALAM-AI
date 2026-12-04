import { PostgresConversationStore } from "./postgres-conversation-store";
import { PostgresDatabase } from "./postgres-database";
import { MemoryRecord } from "../brain/memory/memory-record";

const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
const record: MemoryRecord = {
    tenantId: "tenant-a",
    userId: "user-a",
    id: "message-1",
    type: "conversation",
    content: "private message",
    metadata: {},
    createdAt: new Date()
};
const historyRecords: MemoryRecord[] = Array.from({ length: 125 }, (_, index) => ({
    ...record,
    id: `message-${index}`
}));
const fakeDatabase = {
    transaction: async <T>(operation: (client: any) => Promise<T>) => operation({
        query: async (sql: string, values: unknown[]) => {
            calls.push({ sql, values });
            return { rows: [], rowCount: 1 };
        }
    }),
    ensureTenant: async (_client: unknown, tenantId: string) => {
        if (!tenantId) throw new Error("MEMORY_TENANT_REQUIRED");
    },
    query: async (sql: string, values: readonly unknown[] = []) => {
        calls.push({ sql, values });
        const rows = sql.includes("payload->>'userId'")
            ? historyRecords.map(payload => ({ payload }))
            : [{ payload: record }];
        return { rows, rowCount: rows.length };
    }
} as unknown as PostgresDatabase;

async function run(): Promise<void> {
    const store = new PostgresConversationStore(fakeDatabase);
    await store.save(record);
    const history = await store.getUserMemory("user-a", "tenant-a");
    if (history.length !== 125 || history[0].tenantId !== "tenant-a" || history[0].userId !== "user-a") {
        throw new Error("Persistent conversation history was truncated or returned incorrect identity scope");
    }
    const query = calls.find(call => call.sql.includes("payload->>'userId'"));
    if (!query || query.values[0] !== "tenant-a" || query.values[1] !== "user-a" || /LIMIT\s+\d+/i.test(query.sql)) {
        throw new Error("Conversation history query must be tenant/user scoped and unbounded");
    }
    let missingTenantRejected = false;
    try {
        await store.list("");
    } catch {
        missingTenantRejected = true;
    }
    if (!missingTenantRejected) throw new Error("Persistent conversation listing accepted a missing tenant");
    console.log("POSTGRES CONVERSATION STORE TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });


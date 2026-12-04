import { MemoryStore } from "./memory-store";

async function run(): Promise<void> {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
        const store = new MemoryStore();
        for (let index = 0; index < 1_105; index += 1) {
            await store.save({
                tenantId: "tenant-unbounded",
                userId: "user-unbounded",
                id: `message-${index}`,
                type: "conversation",
                content: "history entry",
                metadata: {},
                createdAt: new Date(index)
            });
        }
        const history = await store.getUserMemory("user-unbounded", "tenant-unbounded");
        const search = await store.search("history entry", "tenant-unbounded");
        const tenantMessages = await store.list("tenant-unbounded");
        if (history.length !== 1_105 || search.length !== 1_105 || tenantMessages.length !== 1_105) {
            throw new Error(`Expected all 1,105 messages; got history=${history.length}, search=${search.length}, list=${tenantMessages.length}`);
        }
        console.log("MEMORY STORE UNBOUNDED RETRIEVAL TEST: PASS");
    } finally {
        if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previousDatabaseUrl;
    }
}

void run().catch(error => { console.error(error); process.exitCode = 1; });


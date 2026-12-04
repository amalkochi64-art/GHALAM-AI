import { MemoryRecord } from "./memory-record";

function requireTenantId(tenantId: unknown): asserts tenantId is string {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
        throw new Error("MEMORY_TENANT_REQUIRED");
    }
}

export class MemoryStore {
    private readonly memories: MemoryRecord[] = [];

    save(record: MemoryRecord): MemoryRecord {
        requireTenantId(record?.tenantId);

        if (!record.userId || !record.id) {
            throw new Error("MEMORY_IDENTITY_REQUIRED");
        }

        const storedRecord = {
            ...record,
            metadata: { ...record.metadata }
        };
        this.memories.push(storedRecord);
        return storedRecord;
    }

    search(query: string, tenantId: string): MemoryRecord[] {
        requireTenantId(tenantId);
        const normalizedQuery = query.toLocaleLowerCase();

        return this.memories
            .filter((memory) =>
                memory.tenantId === tenantId &&
                memory.content.toLocaleLowerCase().includes(normalizedQuery)
            )
            .map((memory) => ({
                ...memory,
                metadata: { ...memory.metadata }
            }));
    }

    getUserMemory(userId: string, tenantId: string): MemoryRecord[] {
        requireTenantId(tenantId);

        return this.memories
            .filter((memory) =>
                memory.tenantId === tenantId &&
                memory.userId === userId
            )
            .map((memory) => ({
                ...memory,
                metadata: { ...memory.metadata }
            }));
    }

    list(tenantId: string): MemoryRecord[] {
        requireTenantId(tenantId);

        return this.memories
            .filter((memory) => memory.tenantId === tenantId)
            .map((memory) => ({
                ...memory,
                metadata: { ...memory.metadata }
            }));
    }
}
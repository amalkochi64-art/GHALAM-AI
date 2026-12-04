import { MemoryRecord } from "./memory-record";
import { PostgresConversationStore } from "../../database/postgres-conversation-store";
import { getSharedDatabase } from "../../database/shared-database";

function requireTenantId(tenantId: unknown): asserts tenantId is string {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) throw new Error("MEMORY_TENANT_REQUIRED");
}

export class MemoryStore {
    private readonly memories: MemoryRecord[] = [];
    private readonly postgres = process.env.DATABASE_URL
        ? new PostgresConversationStore(getSharedDatabase())
        : undefined;

    async save(record: MemoryRecord): Promise<MemoryRecord> {
        requireTenantId(record?.tenantId);
        if (!record.userId || !record.id) throw new Error("MEMORY_IDENTITY_REQUIRED");
        if (this.postgres) return this.postgres.save(record);
        if (this.memories.some(item => item.tenantId === record.tenantId && item.id === record.id)) {
            throw new Error("MEMORY_RECORD_ID_ALREADY_EXISTS");
        }
        this.memories.push(this.copy(record));
        return this.copy(record);
    }

    async search(query: string, tenantId: string): Promise<MemoryRecord[]> {
        requireTenantId(tenantId);
        if (this.postgres) return this.postgres.search(query, tenantId);
        const normalizedQuery = query.toLocaleLowerCase();
        return this.memories
            .filter(memory => memory.tenantId === tenantId && memory.content.toLocaleLowerCase().includes(normalizedQuery))
            .reverse()
            .map(memory => this.copy(memory));
    }

    async getUserMemory(userId: string, tenantId: string): Promise<MemoryRecord[]> {
        requireTenantId(tenantId);
        if (!userId?.trim()) throw new Error("MEMORY_IDENTITY_REQUIRED");
        if (this.postgres) return this.postgres.getUserMemory(userId, tenantId);
        return this.memories
            .filter(memory => memory.tenantId === tenantId && memory.userId === userId)
            .map(memory => this.copy(memory));
    }

    async list(tenantId: string): Promise<MemoryRecord[]> {
        requireTenantId(tenantId);
        if (this.postgres) return this.postgres.list(tenantId);
        return this.memories
            .filter(memory => memory.tenantId === tenantId)
            .reverse()
            .map(memory => this.copy(memory));
    }

    private copy(record: MemoryRecord): MemoryRecord {
        return { ...record, metadata: { ...record.metadata }, createdAt: new Date(record.createdAt) };
    }
}

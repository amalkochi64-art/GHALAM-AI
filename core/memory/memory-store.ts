import { VectorDocument } from "./vector/vector-document";

export interface MemoryEntry {
    id: string;
    tenantId: string;
    userId?: string;
    text: string;
    createdAt: Date;
}

function requireTenantId(tenantId: unknown): asserts tenantId is string {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
        throw new Error("MEMORY_TENANT_REQUIRED");
    }
}

export class MemoryStore {
    private readonly entries: MemoryEntry[] = [];

    save(entry: Omit<MemoryEntry, "createdAt"> & { createdAt?: Date }): MemoryEntry {
        requireTenantId(entry?.tenantId);

        if (!entry.id || !entry.text) {
            throw new Error("MEMORY_ENTRY_REQUIRED_FIELDS");
        }

        const record: MemoryEntry = {
            id: entry.id,
            tenantId: entry.tenantId,
            userId: entry.userId,
            text: entry.text,
            createdAt: entry.createdAt ?? new Date()
        };

        this.entries.push(record);
        return { ...record };
    }

    getByTenant(tenantId: string): MemoryEntry[] {
        requireTenantId(tenantId);

        return this.entries
            .filter((entry) => entry.tenantId === tenantId)
            .map((entry) => ({ ...entry }));
    }

    getUserMemory(tenantId: string, userId: string): MemoryEntry[] {
        requireTenantId(tenantId);

        return this.entries
            .filter((entry) =>
                entry.tenantId === tenantId &&
                entry.userId === userId
            )
            .map((entry) => ({ ...entry }));
    }

    search(tenantId: string, query: string): MemoryEntry[] {
        requireTenantId(tenantId);
        const key = query.trim().toLocaleLowerCase();

        return this.getByTenant(tenantId).filter(
            (entry) => entry.text.toLocaleLowerCase().includes(key)
        );
    }

    toVectorDocuments(tenantId: string): VectorDocument[] {
        return this.getByTenant(tenantId).map((entry) => ({
            tenantId: entry.tenantId,
            id: entry.id,
            text: entry.text,
            embedding: []
        }));
    }
}
import { VectorDocument } from "./vector/vector-document";

export interface MemoryEntry {
    id: string;
    tenantId: string;
    userId?: string;
    text: string;
    createdAt: Date;
}

export class MemoryStore {

    private readonly entries: MemoryEntry[] = [];

    save(entry: Omit<MemoryEntry, "createdAt"> & { createdAt?: Date }): MemoryEntry {
        const record: MemoryEntry = {
            id: entry.id,
            tenantId: entry.tenantId,
            userId: entry.userId,
            text: entry.text,
            createdAt: entry.createdAt ?? new Date()
        };

        this.entries.push(record);
        return record;
    }

    getByTenant(tenantId: string): MemoryEntry[] {
        return this.entries.filter(
            (entry) => entry.tenantId === tenantId
        );
    }

    getUserMemory(tenantId: string, userId: string): MemoryEntry[] {
        return this.entries.filter(
            (entry) =>
                entry.tenantId === tenantId &&
                entry.userId === userId
        );
    }

    search(tenantId: string, query: string): MemoryEntry[] {
        const key = query.trim().toLowerCase();

        return this.getByTenant(tenantId).filter(
            (entry) => entry.text.toLowerCase().includes(key)
        );
    }

    toVectorDocuments(): VectorDocument[] {
        return this.entries.map((entry) => ({
            id: entry.id,
            text: entry.text,
            embedding: []
        }));
    }
}

import { QueryResultRow } from "pg";
import { MemoryRecord } from "../brain/memory/memory-record";
import { PostgresDatabase } from "./postgres-database";

interface ConversationRow extends QueryResultRow {
    payload: MemoryRecord;
}

export class PostgresConversationStore {
    constructor(private readonly database: PostgresDatabase) {}

    async save(record: MemoryRecord): Promise<MemoryRecord> {
        this.validate(record?.tenantId, record?.userId);
        if (!record.id?.trim() || !record.content?.trim()) throw new Error("MEMORY_IDENTITY_REQUIRED");
        const key = `conversation:${record.id}`;
        try {
            await this.database.transaction(async client => {
                await this.database.ensureTenant(client, record.tenantId);
                await client.query(
                    `INSERT INTO memory_documents (tenant_id, id, kind, content, payload, created_at)
                     VALUES ($1, $2, 'brain-conversation', $3, $4::jsonb, $5)`,
                    [record.tenantId, key, record.content, JSON.stringify(record), record.createdAt]
                );
            });
        } catch (error) {
            if (this.errorCode(error) === "23505") throw new Error("MEMORY_RECORD_ID_ALREADY_EXISTS");
            throw error;
        }
        return this.copy(record);
    }

    async search(query: string, tenantId: string): Promise<MemoryRecord[]> {
        this.validateTenant(tenantId);
        const result = await this.database.query<ConversationRow>(
            `SELECT payload FROM memory_documents
             WHERE tenant_id = $1 AND kind = 'brain-conversation' AND content ILIKE $2
             ORDER BY created_at DESC`,
            [tenantId, `%${query.replace(/[\\%_]/g, "\\$&")}%`]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    async getUserMemory(userId: string, tenantId: string): Promise<MemoryRecord[]> {
        this.validate(tenantId, userId);
        const result = await this.database.query<ConversationRow>(
            `SELECT payload FROM (
                 SELECT payload, created_at FROM memory_documents
                 WHERE tenant_id = $1 AND kind = 'brain-conversation' AND payload->>'userId' = $2
                 ORDER BY created_at ASC
             ) conversation_history ORDER BY created_at ASC`,
            [tenantId, userId]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    async list(tenantId: string): Promise<MemoryRecord[]> {
        this.validateTenant(tenantId);
        const result = await this.database.query<ConversationRow>(
            "SELECT payload FROM memory_documents WHERE tenant_id = $1 AND kind = 'brain-conversation' ORDER BY created_at DESC",
            [tenantId]
        );
        return result.rows.map(row => this.fromRow(row));
    }

    private fromRow(row: ConversationRow): MemoryRecord {
        return this.copy({ ...row.payload, createdAt: new Date(row.payload.createdAt) });
    }

    private copy(record: MemoryRecord): MemoryRecord {
        return { ...record, metadata: { ...record.metadata }, createdAt: new Date(record.createdAt) };
    }

    private validate(tenantId: string, userId: string): void {
        this.validateTenant(tenantId);
        if (typeof userId !== "string" || !userId.trim() || userId.length > 128) throw new Error("MEMORY_IDENTITY_REQUIRED");
    }

    private validateTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("MEMORY_TENANT_REQUIRED");
    }

    private errorCode(error: unknown): string | undefined {
        return typeof error === "object" && error !== null && "code" in error
            ? String((error as { code: unknown }).code)
            : undefined;
    }
}


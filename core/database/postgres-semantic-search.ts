import { QueryResultRow } from "pg";
import { EmbeddingEngine } from "../memory/vector/embedding-engine";
import { VectorDocument } from "../memory/vector/vector-document";
import { PostgresDatabase } from "./postgres-database";

interface MemoryRow extends QueryResultRow {
    id: string;
    text: string;
    embedding: number[] | string[] | null;
    payload: Record<string, unknown>;
}

export class PostgresSemanticSearch {
    private readonly embedding = new EmbeddingEngine();

    constructor(private readonly database: PostgresDatabase, private readonly kind: "rag-context" | "rag-product") {}

    async index(tenantId: string, id: string, text: string): Promise<VectorDocument> {
        this.requireTenant(tenantId);
        if (typeof id !== "string" || !id.trim() || id.length > 128 || typeof text !== "string" || !text.trim()) {
            throw new Error("VECTOR_DOCUMENT_INVALID");
        }
        const embedding = this.embedding.embed(text);
        const databaseId = `${this.kind}:${id}`;
        const payload = { tenantId, id, text, embedding };
        try {
            await this.database.transaction(async client => {
                await this.database.ensureTenant(client, tenantId);
                await client.query(
                    `INSERT INTO memory_documents (tenant_id, id, kind, content, embedding, payload)
                     VALUES ($1, $2, $3, $4, $5::real[], $6::jsonb)`,
                    [tenantId, databaseId, this.kind, text, embedding, JSON.stringify(payload)]
                );
            });
        } catch (error) {
            if (this.errorCode(error) === "23505") throw new Error("VECTOR_DOCUMENT_ID_ALREADY_EXISTS");
            throw error;
        }
        return { tenantId, id, text, embedding: [...embedding] };
    }

    async search(tenantId: string, query: string): Promise<Array<{ document: VectorDocument; score: number }>> {
        this.requireTenant(tenantId);
        const queryEmbedding = this.embedding.embed(query);
        const result = await this.database.query<MemoryRow>(
            "SELECT id, content AS text, embedding, payload FROM memory_documents WHERE tenant_id = $1 AND kind = $2 ORDER BY created_at DESC",
            [tenantId, this.kind]
        );
        return result.rows
            .map(row => {
                const document: VectorDocument = {
                    tenantId,
                    id: typeof row.payload.id === "string" ? row.payload.id : row.id.slice(this.kind.length + 1),
                    text: row.text,
                    embedding: Array.isArray(row.embedding) ? row.embedding.map(Number) : []
                };
                return { document, score: this.cosine(queryEmbedding, document.embedding) };
            })
            .sort((left, right) => right.score - left.score)
            .slice(0, 5);
    }

    private cosine(left: number[], right: number[]): number {
        if (left.length === 0 || left.length !== right.length) return 0;
        let dot = 0;
        let leftNorm = 0;
        let rightNorm = 0;
        for (let index = 0; index < left.length; index += 1) {
            dot += left[index] * right[index];
            leftNorm += left[index] ** 2;
            rightNorm += right[index] ** 2;
        }
        return leftNorm === 0 || rightNorm === 0 ? 0 : dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
    }

    private errorCode(error: unknown): string | undefined {
        return typeof error === "object" && error !== null && "code" in error
            ? String((error as { code: unknown }).code)
            : undefined;
    }
}

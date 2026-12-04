import { VectorDocument } from "./vector-document";

function requireTenantId(tenantId: unknown): asserts tenantId is string {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
        throw new Error("VECTOR_TENANT_REQUIRED");
    }
}

function copyDocument(document: VectorDocument): VectorDocument {
    return {
        ...document,
        embedding: [...document.embedding],
        ...(document.metadata && {
            metadata: { ...document.metadata }
        })
    };
}

export class VectorStore {
    private readonly documentsByTenant = new Map<string, VectorDocument[]>();

    private tenantDocuments(tenantId: string): VectorDocument[] {
        requireTenantId(tenantId);

        let documents = this.documentsByTenant.get(tenantId);

        if (!documents) {
            documents = [];
            this.documentsByTenant.set(tenantId, documents);
        }

        return documents;
    }

    add(document: VectorDocument): VectorDocument {
        requireTenantId(document?.tenantId);

        const documents = this.tenantDocuments(document.tenantId);

        if (documents.some((existing) => existing.id === document.id)) {
            throw new Error("VECTOR_DOCUMENT_ID_ALREADY_EXISTS");
        }

        const storedDocument = copyDocument(document);
        documents.push(storedDocument);
        return copyDocument(storedDocument);
    }

    all(tenantId: string): VectorDocument[] {
        return this.tenantDocuments(tenantId).map(copyDocument);
    }

    find(tenantId: string, id: string): VectorDocument | undefined {
        const document = this.tenantDocuments(tenantId).find(
            (candidate) => candidate.id === id
        );

        return document ? copyDocument(document) : undefined;
    }

    similarity(a: number[], b: number[]): number {
        if (a.length !== b.length || a.length === 0) {
            return 0;
        }

        let dot = 0;
        let normA = 0;
        let normB = 0;

        for (let index = 0; index < a.length; index += 1) {
            dot += a[index] * b[index];
            normA += a[index] * a[index];
            normB += b[index] * b[index];
        }

        if (normA === 0 || normB === 0) {
            return 0;
        }

        return dot / (Math.sqrt(normA) * Math.sqrt(normB));
    }

    search(
        tenantId: string,
        vector: number[],
        limit = 5
    ): Array<{ document: VectorDocument; score: number }> {
        if (!Number.isInteger(limit) || limit < 0) {
            throw new Error("VECTOR_SEARCH_LIMIT_INVALID");
        }

        return this.tenantDocuments(tenantId)
            .map((document) => ({
                document: copyDocument(document),
                score: this.similarity(vector, document.embedding)
            }))
            .sort((left, right) => right.score - left.score)
            .slice(0, limit);
    }
}
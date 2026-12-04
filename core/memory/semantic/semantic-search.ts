import { VectorStore } from "../vector/vector-store";
import { EmbeddingEngine } from "../vector/embedding-engine";

export class SemanticSearch {
    private readonly store = new VectorStore();
    private readonly embedding = new EmbeddingEngine();

    index(tenantId: string, id: string, text: string) {
        return this.store.add({
            tenantId,
            id,
            text,
            embedding: this.embedding.embed(text)
        });
    }

    search(tenantId: string, query: string) {
        return this.store.search(
            tenantId,
            this.embedding.embed(query)
        );
    }
}
import { SemanticSearch } from "../../memory/semantic/semantic-search";

export class ProductRetriever {
    private readonly memory = new SemanticSearch();

    addProduct(tenantId: string, id: string, text: string) {
        return this.memory.index(tenantId, id, text);
    }

    search(tenantId: string, query: string) {
        return this.memory.search(tenantId, query);
    }
}
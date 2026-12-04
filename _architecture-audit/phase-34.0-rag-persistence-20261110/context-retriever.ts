import { SemanticSearch } from "../../memory/semantic/semantic-search";

export class ContextRetriever {
    private readonly memory = new SemanticSearch();

    addContext(tenantId: string, id: string, text: string) {
        return this.memory.index(tenantId, id, text);
    }

    retrieve(tenantId: string, query: string) {
        return this.memory.search(tenantId, query);
    }
}
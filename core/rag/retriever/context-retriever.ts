import { SemanticSearch } from "../../memory/semantic/semantic-search";
import { PostgresSemanticSearch } from "../../database/postgres-semantic-search";
import { getSharedDatabase } from "../../database/shared-database";

export class ContextRetriever {
    private readonly memory = new SemanticSearch();
    private readonly postgres = process.env.DATABASE_URL
        ? new PostgresSemanticSearch(getSharedDatabase(), "rag-context")
        : undefined;

    async addContext(tenantId: string, id: string, text: string) {
        return this.postgres
            ? this.postgres.index(tenantId, id, text)
            : this.memory.index(tenantId, id, text);
    }

    async retrieve(tenantId: string, query: string) {
        return this.postgres
            ? this.postgres.search(tenantId, query)
            : this.memory.search(tenantId, query);
    }
}

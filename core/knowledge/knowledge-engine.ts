import { KnowledgeItem } from "./knowledge-item";

function requireTenantId(tenantId: unknown): asserts tenantId is string {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
        throw new Error("KNOWLEDGE_TENANT_REQUIRED");
    }
}

export class KnowledgeEngine {
    private readonly data: KnowledgeItem[] = [];

    add(item: KnowledgeItem): KnowledgeItem {
        requireTenantId(item?.tenantId);

        if (!item.id || !item.content) {
            throw new Error("KNOWLEDGE_REQUIRED_FIELDS");
        }

        this.data.push({ ...item });
        return { ...item };
    }

    search(text: string, tenantId: string): KnowledgeItem[] {
        requireTenantId(tenantId);
        const normalizedText = text.toLocaleLowerCase();

        return this.data
            .filter((item) =>
                item.tenantId === tenantId &&
                item.content.toLocaleLowerCase().includes(normalizedText)
            )
            .map((item) => ({ ...item }));
    }

    list(tenantId: string): KnowledgeItem[] {
        requireTenantId(tenantId);

        return this.data
            .filter((item) => item.tenantId === tenantId)
            .map((item) => ({ ...item }));
    }
}
import { RAGEngine } from "./core/rag/engine/rag-engine";

async function run(): Promise<void> {
    const tenantId = `rag-test-${Date.now()}`;
    const rag = new RAGEngine();
    await rag.addKnowledge(tenantId, "product-001", "Leather executive chair premium design");
    await rag.addKnowledge(tenantId, "product-002", "Modern walnut management desk with drawers");
    const result = await rag.ask(tenantId, "executive chair");
    if (!result.context.length || !result.context.every(item => item.document.tenantId === tenantId)) {
        throw new Error("RAG did not return tenant-scoped context");
    }
    console.log("RAG TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

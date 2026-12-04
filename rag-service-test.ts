import { RAGService } from "./core/rag/service/rag-service";
import { KnowledgeLoader } from "./core/rag/loader/knowledge-loader";
import { RAGController } from "./core/rag/controller/rag-controller";

async function run(): Promise<void> {
    const tenantId = `rag-service-test-${Date.now()}`;
    const rag = new RAGService();
    const loader = new KnowledgeLoader(rag);
    await loader.loadProducts(tenantId);
    const result = await new RAGController(rag).handle(tenantId, "executive desk");
    if (result.products.length === 0 || result.products.some(product => product.document.tenantId !== tenantId)) {
        throw new Error("RAG service did not return tenant-scoped products");
    }
    console.log("RAG SERVICE TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

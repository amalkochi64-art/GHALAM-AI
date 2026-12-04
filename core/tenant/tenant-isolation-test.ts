import {
    createTenantContext,
    assertTenantContext
} from "./tenant-context";
import { ProductService } from "../product/service/product-service";
import { SalesPipeline } from "../sales/pipeline/sales-pipeline";
import { MemoryStore as ConversationMemoryStore } from "../brain/memory/memory-store";
import { MemoryStore as ApplicationMemoryStore } from "../memory/memory-store";
import { SemanticSearch } from "../memory/semantic/semantic-search";
import { RAGEngine } from "../rag/engine/rag-engine";
import { KnowledgeEngine } from "../knowledge/knowledge-engine";

async function run(): Promise<void> {

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error("FAIL: " + message);
    }
}

const tenantRunId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const tenantA = `tenant-a-${tenantRunId}`;
const tenantB = `tenant-b-${tenantRunId}`;
const contextA = createTenantContext(tenantA, "identity-001");

assert(contextA.tenantId === tenantA, "Tenant context preserves tenant-a");
assertTenantContext(contextA, tenantA);

let contextViolationDetected = false;
try {
    assertTenantContext(contextA, tenantB);
} catch {
    contextViolationDetected = true;
}
assert(contextViolationDetected, "Mismatched tenant context is rejected");

const products = new ProductService();
await products.create({
    id: "overlapping-product-id",
    name: "Tenant Alpha Chair",
    category: "chair",
    price: 100,
    stock: 0,
    features: []
}, tenantA);
await products.create({
    id: "overlapping-product-id",
    name: "Tenant Beta Desk",
    category: "desk",
    price: 900,
    stock: 0,
    features: []
}, tenantB);

assert(
    (await products.getProduct("overlapping-product-id", tenantA))?.name ===
        "Tenant Alpha Chair",
    "Product lookup returns tenant-a data"
);
assert(
    (await products.getProduct("overlapping-product-id", tenantB))?.name ===
        "Tenant Beta Desk",
    "Overlapping product IDs remain tenant-scoped"
);
assert(
    (await products.searchProducts("Alpha", tenantB)).length === 0,
    "Product search cannot return another tenant's data"
);

await products.updateProduct(
    "overlapping-product-id",
    { price: 125 },
    tenantA
);
assert(
    (await products.getProduct("overlapping-product-id", tenantB))?.price === 900,
    "Product update cannot change another tenant's data"
);

await products.deleteProduct("overlapping-product-id", tenantB);
assert(
    (await products.getProduct("overlapping-product-id", tenantA)) !== undefined,
    "Product deletion cannot remove another tenant's data"
);

let missingProductTenantRejected = false;
try {
    await products.getProducts(undefined as unknown as string);
} catch {
    missingProductTenantRejected = true;
}
assert(
    missingProductTenantRejected,
    "Product access rejects a missing tenant instead of using a default"
);

const sales = new SalesPipeline();
let missingLeadTenantRejected = false;
try {
    await sales.create({
        tenantId: undefined as unknown as string,
        id: "missing-tenant-lead",
        customerId: "customer-x",
        stage: "new",
        value: 1,
        createdAt: new Date()
    });
} catch {
    missingLeadTenantRejected = true;
}
assert(
    missingLeadTenantRejected,
    "Lead creation rejects a missing tenant instead of using a default"
);
await sales.create({
    tenantId: tenantA,
    id: "overlapping-lead-id",
    customerId: "customer-a",
    stage: "new",
    value: 100,
    createdAt: new Date()
});
await sales.create({
    tenantId: tenantB,
    id: "overlapping-lead-id",
    customerId: "customer-b",
    stage: "new",
    value: 900,
    createdAt: new Date()
});

assert(
    (await sales.list(tenantA))[0]?.customerId === "customer-a",
    "Lead list returns tenant-a data"
);
assert(
    (await sales.list(tenantB))[0]?.customerId === "customer-b",
    "Overlapping lead IDs remain tenant-scoped"
);

const concurrentLeadTransitions = await Promise.allSettled([
    sales.move("overlapping-lead-id", "qualified", tenantA, "new"),
    sales.move("overlapping-lead-id", "lost", tenantA, "new")
]);
const transitionSuccesses = concurrentLeadTransitions.filter(result => result.status === "fulfilled");
const transitionConflicts = concurrentLeadTransitions.filter(result =>
    result.status === "rejected" && result.reason instanceof Error && result.reason.message === "SALES_LEAD_STAGE_CONFLICT"
);
assert(transitionSuccesses.length === 1 && transitionConflicts.length === 1,
    "Concurrent lead-stage changes allow exactly one compare-and-set winner");
const tenantALead = (await sales.list(tenantA))[0];
assert(
    tenantALead?.stage === "qualified" || tenantALead?.stage === "lost",
    "Winning lead-stage transition is persisted in its tenant"
);
assert(
    (await sales.list(tenantB))[0]?.stage === "new",
    "Lead update cannot change another tenant's data"
);

let missingSalesTenantRejected = false;
try {
    await sales.list(undefined as unknown as string);
} catch {
    missingSalesTenantRejected = true;
}
assert(
    missingSalesTenantRejected,
    "Lead access rejects a missing tenant instead of using a default"
);

const conversationMemory = new ConversationMemoryStore();
await conversationMemory.save({
    id: "overlapping-memory-id",
    tenantId: tenantA,
    userId: "same-user",
    type: "conversation",
    content: "alpha-private conversation",
    metadata: {},
    createdAt: new Date()
});
await conversationMemory.save({
    id: "overlapping-memory-id",
    tenantId: tenantB,
    userId: "same-user",
    type: "conversation",
    content: "beta-private conversation",
    metadata: {},
    createdAt: new Date()
});
assert(
    (await conversationMemory.search("private", tenantA)).length === 1 &&
        (await conversationMemory.search("beta-private", tenantA)).length === 0,
    "Conversation search is tenant-scoped"
);
assert(
    (await conversationMemory.getUserMemory("same-user", tenantA))[0]?.content ===
        "alpha-private conversation",
    "Conversation history is scoped by tenant and identity"
);
assert(
    (await conversationMemory.list(tenantB))[0]?.content ===
        "beta-private conversation",
    "Conversation listing is tenant-scoped"
);

const applicationMemory = new ApplicationMemoryStore();
applicationMemory.save({
    id: "overlapping-memory-id",
    tenantId: tenantA,
    userId: "same-user",
    text: "alpha-vector-memory"
});
applicationMemory.save({
    id: "overlapping-memory-id",
    tenantId: tenantB,
    userId: "same-user",
    text: "beta-vector-memory"
});
assert(
    applicationMemory.toVectorDocuments(tenantA).length === 1 &&
        applicationMemory.toVectorDocuments(tenantA)[0].text ===
            "alpha-vector-memory",
    "Memory-to-vector export excludes other tenants"
);

const semanticSearch = new SemanticSearch();
semanticSearch.index(tenantA, "overlapping-vector-id", "alpha-vector-secret");
semanticSearch.index(tenantB, "overlapping-vector-id", "beta-vector-secret");
const tenantAVectors = semanticSearch.search(tenantA, "beta-vector-secret");
assert(
    tenantAVectors.length > 0 &&
        tenantAVectors.every(
            (entry) => entry.document.tenantId === tenantA
        ) &&
        tenantAVectors.every(
            (entry) => !entry.document.text.includes("beta-vector-secret")
        ),
    "Vector search never returns another tenant's documents"
);

const knowledge = new KnowledgeEngine();
knowledge.add({
    tenantId: tenantA,
    id: "overlapping-knowledge-id",
    category: "product",
    title: "Alpha",
    content: "alpha-knowledge-secret"
});
knowledge.add({
    tenantId: tenantB,
    id: "overlapping-knowledge-id",
    category: "product",
    title: "Beta",
    content: "beta-knowledge-secret"
});
assert(
    knowledge.search("beta-knowledge-secret", tenantA).length === 0 &&
        knowledge.list(tenantA)[0]?.content === "alpha-knowledge-secret",
    "Knowledge search and listing are tenant-scoped"
);

const rag = new RAGEngine();
await rag.addKnowledge(tenantA, "overlapping-rag-id", "alpha-rag-secret");
await rag.addKnowledge(tenantB, "overlapping-rag-id", "beta-rag-secret");
const tenantARagResult = await rag.ask(tenantA, "beta-rag-secret");
assert(
    tenantARagResult.context.length > 0 &&
        tenantARagResult.context.every(
            (entry) => entry.document.tenantId === tenantA
        ) &&
        !tenantARagResult.answer.includes("beta-rag-secret"),
    "RAG retrieval and generated context stay within the tenant"
);

let missingRagTenantRejected = false;
try {
    await rag.ask(undefined as unknown as string, "secret");
} catch {
    missingRagTenantRejected = true;
}
assert(
    missingRagTenantRejected,
    "RAG rejects missing tenant context"
);

let missingKnowledgeTenantRejected = false;
try {
    knowledge.list(undefined as unknown as string);
} catch {
    missingKnowledgeTenantRejected = true;
}
assert(
    missingKnowledgeTenantRejected,
    "Knowledge access rejects missing tenant context"
);

console.log("TENANT ISOLATION TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

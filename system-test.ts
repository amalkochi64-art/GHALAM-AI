import { createTenantContext } from "./core/tenant/tenant-context";
import { AIBrain } from "./core/brain/ai-brain";
import { SalesPipeline } from "./core/sales/pipeline/sales-pipeline";
import { KnowledgeEngine } from "./core/knowledge/knowledge-engine";
import { ApprovalEngine } from "./core/admin/approval/approval-engine";

async function run(): Promise<void> {
    const brain = new AIBrain();
    // This is an application-level smoke test, not a PostgreSQL integration test.
    // Force the in-memory adapter so reruns never write fixed test IDs into a real database.
    const sales = new SalesPipeline({ persistence: "memory" });
    const knowledge = new KnowledgeEngine();
    const approval = new ApprovalEngine();

    console.log(await brain.process("GHALAM-001", "user-001", "قیمت میز مدیریت", createTenantContext("GHALAM-001", "user-001")));
    console.log(await sales.create({
        tenantId: "GHALAM-001",
        id: "lead-001",
        customerId: "user-001",
        stage: "new",
        value: 50_000_000,
        createdAt: new Date()
    }));
    console.log(knowledge.add({
        tenantId: "GHALAM-001",
        id: "p1",
        category: "desk",
        title: "میز مدیریت",
        content: "میز مدیریت کلاسیک MDF"
    }));
    console.log(await approval.request("GHALAM-001", "send quotation"));
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

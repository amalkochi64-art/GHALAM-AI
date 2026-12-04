import { createTenantContext } from "./core/tenant/tenant-context";
import { AIBrain } from "./core/brain/ai-brain";

async function run(): Promise<void> {
    const brain = new AIBrain();
    console.log(await brain.process("GHALAM-001", "customer-001", "قیمت میز مدیریت لوکس چنده؟", createTenantContext("GHALAM-001", "customer-001")));
    console.log(await brain.process("GHALAM-001", "customer-001", "مشکل سفارش دارم", createTenantContext("GHALAM-001", "customer-001")));
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

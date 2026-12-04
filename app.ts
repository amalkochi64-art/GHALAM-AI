import { createTenantContext } from "./core/tenant/tenant-context";
import { AIKernel } from "./core/kernel/ai-kernel";


const kernel = new AIKernel();



async function run(): Promise<void> {
const result = await kernel.run({
tenantId:"GHALAM-001",
tenantContext:createTenantContext("GHALAM-001","001"),
userId:"001",

    message:
    "قیمت صندلی مدیریتی چنده؟"

});



console.log(result);
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

import { createTenantContext } from "./core/tenant/tenant-context";
import {AIOrchestrator} from "./core/orchestrator/ai-orchestrator";


const ai = new AIOrchestrator();

async function run(): Promise<void> {
const result = await ai.process({
    tenantId:"GHALAM-001",
    tenantContext:createTenantContext(
        "GHALAM-001",
        "customer-001"
    ),
    intent:"sales",
    data:{
        tenantId:"GHALAM-001",
        tenantContext:createTenantContext(
            "GHALAM-001",
            "customer-001"
        ),
        id:"offer-001",
        customerId:"customer-001",
        products:[
            "میز مدیریت"
        ],
        amount:50000000
    }

});


console.log(
    JSON.stringify(
        result,
        null,
        2
    )
);
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

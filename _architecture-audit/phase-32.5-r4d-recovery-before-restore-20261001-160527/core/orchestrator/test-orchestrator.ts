import { createTenantContext } from "../tenant/tenant-context";
import { AIOrchestrator } from "./ai-orchestrator";

const ai = new AIOrchestrator();

const result = ai.process({
tenantId:"GHALAM-001",
tenantContext:createTenantContext(
    "GHALAM-001",
    "001"
),
userId:"001",

    message: "قیمت میز مدیریت چنده؟"

});


console.log("🔥 ORCHESTRATOR TEST");

console.log(result);
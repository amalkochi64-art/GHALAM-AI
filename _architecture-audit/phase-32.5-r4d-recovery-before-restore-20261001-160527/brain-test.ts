import { createTenantContext } from "./core/tenant/tenant-context";
import { AIBrain } from "./core/brain/ai-brain";


const brain =
new AIBrain();



console.log(

brain.process(

"GHALAM-001",

"customer-001",

"قیمت میز مدیریت لوکس چنده؟",
createTenantContext(
    "GHALAM-001",
    "customer-001"
)
))

);



console.log(

brain.process(

"GHALAM-001",

"customer-001",

"مشکل سفارش دارم",
createTenantContext(
    "GHALAM-001",
    "customer-001"
)
))

);

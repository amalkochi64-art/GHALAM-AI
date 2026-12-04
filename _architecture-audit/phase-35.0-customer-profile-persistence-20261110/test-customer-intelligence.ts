import { CustomerMemory } from "./memory/customer-memory";
import { CustomerRepository } from "../database/repository/customer-repository";


const memory = new CustomerMemory();


console.log("ًں§  CUSTOMER MEMORY TEST START");


memory.save({

    tenantId: "tenant-a",

    id: "001",

    name: "Ali",

    phone: "09120000000",

    budget: "5000000",

    interests: [
        "office-chair",
        "management-desk"
    ],

    purchaseStage: "INTERESTED"

});


console.log(
    "SAVE:",
    memory.get("tenant-a", "001")
);


memory.update(
    "tenant-a",
    "001",
    {
        budget: "10000000",
        purchaseStage: "HOT_LEAD"
    }
);


console.log(
    "UPDATE:",
    memory.get("tenant-a", "001")
);


console.log(
    "ALL CUSTOMERS:",
    memory.getAll("tenant-a")
);

memory.save({ tenantId: "tenant-b", id: "001", name: "Other tenant", interests: [], purchaseStage: "NEW" });
if (memory.get("tenant-b", "001")?.name !== "Other tenant" || memory.get("tenant-a", "001")?.name !== "Ali") {
    throw new Error("Customer memory leaked data between tenants with overlapping IDs");
}
if (memory.getAll("tenant-b").length !== 1 || memory.getAll("tenant-a").length !== 1) {
    throw new Error("Customer listing was not tenant scoped");
}
try {
    memory.get("", "001");
    throw new Error("Missing tenant was accepted");
} catch (error) {
    if ((error as Error).message === "Missing tenant was accepted") throw error;
}
console.log("CUSTOMER TENANT ISOLATION TEST: PASS");
const repository = new CustomerRepository();
repository.create({ tenantId: "tenant-a", id: "same-id", name: "A", score: 0, createdAt: new Date() });
repository.create({ tenantId: "tenant-b", id: "same-id", name: "B", score: 0, createdAt: new Date() });
if (repository.find("tenant-a", "same-id")?.name !== "A" || repository.find("tenant-b", "same-id")?.name !== "B") {
    throw new Error("CustomerRepository leaked data across tenants");
}
if (repository.list("tenant-a").length !== 1 || repository.list("tenant-b").length !== 1) {
    throw new Error("CustomerRepository list was not tenant scoped");
}
console.log("CUSTOMER REPOSITORY TENANT ISOLATION TEST: PASS");
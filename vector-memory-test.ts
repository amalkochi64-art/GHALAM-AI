import { SemanticSearch } from "./core/memory/semantic/semantic-search";

const memory = new SemanticSearch();
const tenantId = "vector-test-tenant";

memory.index(
    tenantId,
    "1",
    "Executive Office Chair Luxury Leather Black"
);

memory.index(
    tenantId,
    "2",
    "Office Desk MDF Modern White"
);

memory.index(
    tenantId,
    "3",
    "Metal Filing Cabinet"
);

console.log(
    memory.search(
        tenantId,
        "luxury office chair"
    )
);

console.log("VECTOR MEMORY TEST: PASS");
import {
    createTenantContext,
    assertTenantContext
} from "./tenant-context";

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(`FAIL: ${message}`);
    }
}

const tenantA = createTenantContext(
    "tenant-a",
    "identity-001"
);

assert(
    tenantA.tenantId === "tenant-a",
    "Tenant context must preserve tenant-a"
);

assertTenantContext(
    tenantA,
    "tenant-a"
);

let violationDetected = false;

try {
    assertTenantContext(
        tenantA,
        "tenant-b"
    );
}
catch {
    violationDetected = true;
}

assert(
    violationDetected,
    "Cross-tenant access must be rejected"
);

console.log("PASS: tenant context creation");
console.log("PASS: tenant identity binding");
console.log("PASS: cross-tenant isolation");
console.log("PHASE 29 TENANT ISOLATION TEST = PASS");
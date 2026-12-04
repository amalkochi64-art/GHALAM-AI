import { AIKernel } from "../kernel/ai-kernel";
import { CoreAdapter } from "../../apps/api/src/core-adapter";
import { GhalamRuntime } from "../runtime/ghalam-runtime";
import { createTenantContext } from "./tenant-context";

async function run(): Promise<void> {

function assert(
    condition: boolean,
    message: string
): void {

    if (!condition) {
        throw new Error(
            "ASSERTION FAILED: " +
            message
        );
    }

    console.log(
        "PASS:",
        message
    );
}

console.log("");
console.log(
    "============================================================"
);
console.log(
    "PHASE 30 TENANT CONTEXT INTEGRATION TEST"
);
console.log(
    "============================================================"
);

const tenantA =
    "phase30-tenant-a";

const tenantB =
    "phase30-tenant-b";

const identityA =
    "phase30-identity-a";

const tenantContext =
    createTenantContext(
        tenantA,
        identityA
    );

assert(
    tenantContext.tenantId === tenantA,
    "TenantContext preserves tenant identity"
);

assert(
    tenantContext.identityId === identityA,
    "TenantContext preserves user identity"
);

const kernel =
    new AIKernel();

const kernelResult =
    await kernel.run({

        tenantId:
            tenantA,

        userId:
            identityA,

        message:
            "قیمت صندلی مدیریتی چنده؟",

        tenantContext

    });

assert(
    kernelResult !== undefined,
    "AIKernel processes request with TenantContext"
);

assert(
    kernelResult.intent === "sales",
    "AIKernel resolves sales intent"
);

assert(
    "action" in kernelResult &&
    kernelResult.action === "START_SALES",
    "AIKernel resolves START_SALES action"
);

const adapter =
    new CoreAdapter();

const adapterResult =
    await adapter.process({

        tenantId:
            tenantA,

        userId:
            identityA,

        message:
            "قیمت صندلی مدیریتی چنده؟"

    });

assert(
    adapterResult !== undefined,
    "CoreAdapter propagates TenantContext"
);

assert(
    "action" in adapterResult &&
    adapterResult.action === "START_SALES",
    "CoreAdapter reaches START_SALES"
);

const runtime =
    new GhalamRuntime();

const runtimeResult =
    await runtime.message(
        tenantA,
        identityA,
        "قیمت صندلی مدیریتی چنده؟"
    );

assert(
    runtimeResult !== undefined,
    "GhalamRuntime propagates TenantContext"
);

let isolationRejected =
    false;

try {

    await kernel.run({

        tenantId:
            tenantB,

        userId:
            identityA,

        message:
            "قیمت صندلی مدیریتی چنده؟",

        tenantContext

    });

}
catch (
    error
) {

    isolationRejected =
        String(error).includes(
            "TENANT_ISOLATION_VIOLATION"
        );
}

assert(
    isolationRejected,
    "Cross-tenant context mismatch is rejected"
);

console.log("");
console.log(
    "============================================================"
);
console.log(
    "PHASE 30 TENANT CONTEXT INTEGRATION = PASS"
);
console.log(
    "============================================================"
);
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

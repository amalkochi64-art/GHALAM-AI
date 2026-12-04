import { CoreAdapter } from "../../apps/api/src/core-adapter";
import { AIKernel } from "../kernel/ai-kernel";
import { createTenantContext } from "../tenant/tenant-context";
import { InMemoryLearningRepository } from "./memory/in-memory-learning-repository";
import { LearningEngine } from "./learning-engine";

async function run(): Promise<void> {
    const repository = new InMemoryLearningRepository();
    const learning = new LearningEngine(repository, { canApprove: () => false });
    const adapter = new CoreAdapter(new AIKernel(learning));
    const tenantA = "api-learning-tenant-a";
    const tenantB = "api-learning-tenant-b";
    const userA = "api-learning-user-a";

    const processed = await adapter.process({
        tenantId: tenantA,
        userId: userA,
        roles: ["sales"],
        intent: "PING"
    }, { recordLearning: false });

    if (!("action" in processed) || processed.action !== "PING") throw new Error("API_LEARNING_TEST_REQUEST_DID_NOT_REACH_KERNEL");
    if ((await repository.listExperiences(createTenantContext(tenantA, userA))).length !== 0) {
        throw new Error("API_LEARNING_CAPTURE_HAPPENED_BEFORE_COMMIT");
    }

    await adapter.recordApiOutcome({
        tenantId: tenantA,
        userId: userA,
        action: "PING",
        intent: "general",
        messageLength: 4,
        inputKeys: ["customerId", "roles"],
        outcome: "succeeded",
        resultType: "object",
        resultKeys: ["action", "confidence"]
    });

    const experiencesA = await repository.listExperiences(createTenantContext(tenantA, userA));
    const experiencesB = await repository.listExperiences(createTenantContext(tenantB, "other-user"));
    if (experiencesA.length !== 1 || experiencesB.length !== 0) {
        throw new Error("API_LEARNING_TENANT_ISOLATION_FAILED");
    }
    if (experiencesA[0].outcome !== "succeeded" || experiencesA[0].learningSignalKey !== "api:ping") {
        throw new Error("API_LEARNING_OUTCOME_NOT_PERSISTED");
    }
    if (experiencesA[0].inputSummary.includes(userA) || experiencesA[0].outputSummary.includes(userA)) {
        throw new Error("API_LEARNING_STORED_RAW_IDENTITY");
    }

    // The default CoreAdapter path captures an outcome automatically for non-HTTP callers.
    await adapter.process({ tenantId: tenantA, userId: userA, roles: ["sales"], intent: "PING" });
    const finalExperiences = await repository.listExperiences(createTenantContext(tenantA, userA));
    if (finalExperiences.length !== 2) throw new Error("API_LEARNING_DEFAULT_CAPTURE_FAILED");

    console.log("API LEARNING INTEGRATION TEST: PASS");
}

void run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

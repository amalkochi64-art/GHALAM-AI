import { randomUUID } from "node:crypto";
import { MemoryStore } from "./memory/memory-store";
import { DecisionEngine } from "./decision/decision-engine";
import { TenantContext, assertTenantContext } from "../tenant/tenant-context";

export class AIBrain {
    readonly memory = new MemoryStore();
    readonly decision = new DecisionEngine();

    async process(tenantId: string, userId: string, message: string, tenantContext: TenantContext) {
        assertTenantContext(tenantContext, tenantId);
        const record = {
            id: randomUUID(),
            tenantId,
            userId,
            type: "conversation",
            content: message,
            metadata: {},
            createdAt: new Date()
        };
        await this.memory.save(record);
        const history = await this.memory.getUserMemory(userId, tenantId);
        return this.decision.decide({ tenantId, userId, message, history });
    }
}

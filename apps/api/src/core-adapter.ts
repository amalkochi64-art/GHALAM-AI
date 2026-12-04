import { AIKernel, AIKernelInput, ApiLearningOutcomeInput } from "../../../core/kernel/ai-kernel";
import { createTenantContext } from "../../../core/tenant/tenant-context";

export interface AIRequest {
    tenantId: string;
    userId?: string;
    roles?: string[];
    message?: string;
    intent?: string;
    data?: unknown;
}

export class CoreAdapter {
    private readonly kernel: AIKernel;

    constructor(kernel?: AIKernel) {
        this.kernel = kernel ?? new AIKernel();
    }

    async process(input: AIRequest, options: { recordLearning?: boolean } = {}) {
        const tenantId = input.tenantId;
        const userId = String(input.userId ?? "anonymous-user");
        const tenantContext = createTenantContext(tenantId, userId);

        return this.kernel.run({
            ...(input as AIKernelInput),
            tenantId,
            userId,
            data: {
                ...(input.data && typeof input.data === "object" ? input.data : {}),
                roles: input.roles ?? []
            },
            tenantContext,
            recordLearning: options.recordLearning
        });
    }

    async recordApiOutcome(input: Omit<ApiLearningOutcomeInput, "tenantContext"> & { tenantId: string; userId: string }): Promise<void> {
        const tenantContext = createTenantContext(input.tenantId, input.userId);
        await this.kernel.recordApiOutcome({
            ...input,
            tenantContext
        });
    }

    async getConversationHistory(tenantId: string, userId: string) {
        const tenantContext = createTenantContext(tenantId, userId);
        return this.kernel.getConversationHistory(tenantId, userId, tenantContext);
    }
}

export const coreAdapter = new CoreAdapter();

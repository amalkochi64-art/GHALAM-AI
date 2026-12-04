import { AIKernel, AIKernelInput } from "../../../core/kernel/ai-kernel";
import { createTenantContext } from "../../../core/tenant/tenant-context";

export interface AIRequest {
    tenantId?: string;
    userId?: string;
    message?: string;
    intent?: string;
    data?: unknown;
}

export class CoreAdapter {

    private readonly kernel: AIKernel;

    constructor() {
        this.kernel = new AIKernel();
    }

    process(input: AIRequest) {

        const tenantId =
            String(
                input.tenantId ??
                "default-tenant"
            );

        const userId =
            String(
                input.userId ??
                "anonymous-user"
            );

        const tenantContext =
            createTenantContext(
                tenantId,
                userId
            );

        return this.kernel.run({
            ...(input as AIKernelInput),
            tenantId,
            userId,
            tenantContext
        });

    }

}

export const coreAdapter = new CoreAdapter();

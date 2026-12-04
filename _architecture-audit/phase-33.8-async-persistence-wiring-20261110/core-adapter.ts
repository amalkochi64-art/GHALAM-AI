import { AIKernel, AIKernelInput } from "../../../core/kernel/ai-kernel";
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

    constructor() {
        this.kernel = new AIKernel();
    }

    process(input: AIRequest) {

        const tenantId = input.tenantId;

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
            data: {
                ...(input.data && typeof input.data === "object" ? input.data : {}),
                roles: input.roles ?? []
            },
            tenantContext
        });

    }

}

export const coreAdapter = new CoreAdapter();

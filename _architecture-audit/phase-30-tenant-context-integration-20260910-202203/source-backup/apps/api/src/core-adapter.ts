import { AIKernel, AIKernelInput } from "../../../core/kernel/ai-kernel";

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

        return this.kernel.run(
            input as AIKernelInput
        );

    }

}

export const coreAdapter = new CoreAdapter();

import { AIKernel } from "../../../core/kernel/ai-kernel";

export interface AIRequest {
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
        return this.kernel.run(input);
    }

}

export const coreAdapter = new CoreAdapter();

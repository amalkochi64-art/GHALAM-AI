import { AIOrchestrator } from "../orchestrator/ai-orchestrator";
import { AIBrain } from "../brain/ai-brain";

export interface AIKernelInput {
    tenantId?: string;
    userId?: string;
    message?: string;
    intent?: string;
    data?: unknown;
}

export class AIKernel {

    private readonly orchestrator: AIOrchestrator;
    private readonly brain: AIBrain;

    constructor() {

        this.orchestrator = new AIOrchestrator();
        this.brain = new AIBrain();

        console.log(
            "GHALAM AI KERNEL INITIALIZED"
        );

    }

    run(input: AIKernelInput) {

        const tenantId =
            input.tenantId ??
            "default-tenant";

        const userId =
            input.userId ??
            "anonymous-user";

        const message =
            input.message ??
            "";

        /*
         * Explicit intent remains supported.
         * If no intent is supplied, the Brain becomes
         * the canonical intent-routing layer.
         */
        const brainResult =
            message.trim().length > 0
                ? this.brain.process(
                    tenantId,
                    userId,
                    message
                )
                : {
                    action: input.intent ?? "GENERAL_RESPONSE",
                    confidence: 100,
                    intent: input.intent ?? "unknown"
                };

        /*
         * The Brain has already converted the natural-language
         * message into a canonical business action.
         *
         * Example:
         *
         * "قیمت صندلی مدیریتی چنده؟"
         *        ↓
         * intent = sales
         *        ↓
         * action = START_SALES
         */
        const result =
            this.orchestrator.execute(
                brainResult.action,
                input.data ?? input
            );

        return {
            ...result,
            intent: brainResult.intent,
            confidence: brainResult.confidence
        };

    }

}

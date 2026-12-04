import { ReasoningEngine } from "../reasoning/reasoning-engine";

export class DecisionEngine {
    private readonly reasoning: ReasoningEngine;

    constructor(reasoning = new ReasoningEngine()) {
        this.reasoning = reasoning;
    }

    async decide(context: { tenantId: string; userId: string; message: string; history: unknown[] }) {
        const result = await this.reasoning.analyze(context);
        return {
            action: this.mapAction(result.intent),
            confidence: result.confidence,
            intent: result.intent
        };
    }

    private mapAction(intent: string): string {
        switch (intent) {
            case "sales": return "START_SALES";
            case "support": return "START_SUPPORT";
            default: return "GENERAL_RESPONSE";
        }
    }
}

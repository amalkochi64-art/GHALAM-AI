import { AIContext } from "../context/ai-context";
import { IntentClassification, IntentProvider, OpenAIResponsesIntentProvider } from "./intent-provider";

export interface ReasoningResult extends IntentClassification {
    context: AIContext;
    source: "openai" | "local" | "local-fallback";
}

export class ReasoningEngine {
    constructor(private readonly provider: IntentProvider | undefined = OpenAIResponsesIntentProvider.fromEnvironment()) {}

    async analyze(context: AIContext): Promise<ReasoningResult> {
        if (this.provider) {
            try {
                const classification = await this.provider.classify(context.message);
                return { ...classification, context, source: "openai" };
            } catch (error) {
                const code = error instanceof Error ? error.message : "UNKNOWN_PROVIDER_ERROR";
                console.warn("AI_INTENT_PROVIDER_FALLBACK", code.slice(0, 80));
                return { ...this.classifyLocally(context.message), context, source: "local-fallback" };
            }
        }
        return { ...this.classifyLocally(context.message), context, source: "local" };
    }

    private classifyLocally(message: string): IntentClassification {
        const text = message.toLocaleLowerCase();
        if (["پشتیبانی", "مشکل", "شکایت", "خراب", "support", "issue", "complaint"].some(term => text.includes(term))) {
            return { intent: "support", confidence: 85 };
        }
        if (["قیمت", "خرید", "میز", "صندلی", "سفارش", "price", "buy", "purchase"].some(term => text.includes(term))) {
            return { intent: "sales", confidence: 90 };
        }
        return { intent: "general", confidence: 50 };
    }
}

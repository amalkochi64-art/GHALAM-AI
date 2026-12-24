import { AIContext } from "../context/ai-context";
import { ClaudeIntentProvider, GeminiIntentProvider, IntentClassification, IntentProvider, OpenAIResponsesIntentProvider } from "./intent-provider";

export interface ReasoningResult extends IntentClassification {
    context: AIContext;
    source: "claude" | "gemini" | "openai" | "local" | "local-fallback";
}

function providerFromEnvironment(env: NodeJS.ProcessEnv = process.env): IntentProvider | undefined {
    const selected = env.AI_PROVIDER?.trim().toLowerCase();
    if (selected === "local") return undefined;
    if (selected === "claude") {
        const provider = ClaudeIntentProvider.fromEnvironment(env);
        if (!provider) throw new Error("CLAUDE_API_KEY_REQUIRED");
        return provider;
    }
    if (selected === "gemini") return GeminiIntentProvider.fromEnvironment(env);
    if (selected === "openai") return OpenAIResponsesIntentProvider.fromEnvironment(env);
    if (selected) throw new Error("AI_PROVIDER_UNSUPPORTED");
    if (env.GEMINI_API_KEY && !/^(your_|replace_|<)/i.test(env.GEMINI_API_KEY.trim())) return GeminiIntentProvider.fromEnvironment(env);
    if (env.CLAUDE_API_KEY && !/^(your_|replace_|<)/i.test(env.CLAUDE_API_KEY.trim())) return ClaudeIntentProvider.fromEnvironment(env);
    return OpenAIResponsesIntentProvider.fromEnvironment(env);
}

export class ReasoningEngine {
    constructor(private readonly provider: IntentProvider | undefined = providerFromEnvironment()) {}

    async analyze(context: AIContext): Promise<ReasoningResult> {
        if (this.provider) {
            try {
                const classification = await this.provider.classify(context.message);
                const source = this.provider instanceof ClaudeIntentProvider ? "claude" : this.provider instanceof GeminiIntentProvider ? "gemini" : "openai";
                return { ...classification, context, source };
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

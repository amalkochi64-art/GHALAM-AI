import { AIContext } from "../context/ai-context";
import { GeminiIntentProvider, IntentClassification, IntentProvider, OpenAIResponsesIntentProvider } from "./intent-provider";
import { OpenAICompatibleIntentProvider } from "./openai-compatible-intent-provider";

type ProviderName = "gemini" | "openai" | "inferway" | "malibu";
interface NamedProvider {
    name: ProviderName;
    provider: IntentProvider;
}

export interface ReasoningResult extends IntentClassification {
    context: AIContext;
    source: ProviderName | "local" | "local-fallback";
}

function providerFor(name: ProviderName, env: NodeJS.ProcessEnv): IntentProvider | undefined {
    if (name === "gemini") return GeminiIntentProvider.fromEnvironment(env);
    if (name === "openai") return OpenAIResponsesIntentProvider.fromEnvironment(env);
    return OpenAICompatibleIntentProvider.fromEnvironment(name, env);
}

function configuredProviders(env: NodeJS.ProcessEnv = process.env): NamedProvider[] {
    const selected = env.AI_PROVIDER?.trim().toLowerCase();
    if (selected === "local") return [];
    const supported: ProviderName[] = ["gemini", "openai", "inferway", "malibu"];
    if (selected && !supported.includes(selected as ProviderName)) throw new Error("AI_PROVIDER_UNSUPPORTED");

    const defaultPrimary: ProviderName = env.GEMINI_API_KEY && !/^(your_|replace_|<)/i.test(env.GEMINI_API_KEY.trim())
        ? "gemini"
        : "openai";
    const primary = (selected || defaultPrimary) as ProviderName;
    const fallbackNames = (env.AI_PROVIDER_FALLBACKS || "")
        .split(",")
        .map(value => value.trim().toLowerCase())
        .filter(Boolean);
    if (fallbackNames.some(name => !supported.includes(name as ProviderName))) {
        throw new Error("AI_PROVIDER_FALLBACK_UNSUPPORTED");
    }

    const orderedNames = [primary, ...fallbackNames as ProviderName[]]
        .filter((name, index, values) => values.indexOf(name) === index);
    return orderedNames.flatMap(name => {
        const provider = providerFor(name, env);
        return provider ? [{ name, provider }] : [];
    });
}

function sourceForInjectedProvider(provider: IntentProvider): ProviderName {
    if (provider instanceof GeminiIntentProvider) return "gemini";
    if (provider instanceof OpenAIResponsesIntentProvider) return "openai";
    if (provider instanceof OpenAICompatibleIntentProvider) return provider.providerName;
    return "openai";
}

export class ReasoningEngine {
    private readonly providers: NamedProvider[];

    constructor(provider?: IntentProvider) {
        this.providers = provider
            ? [{ name: sourceForInjectedProvider(provider), provider }]
            : configuredProviders();
    }

    async analyze(context: AIContext): Promise<ReasoningResult> {
        for (const entry of this.providers) {
            try {
                const classification = await entry.provider.classify(context.message);
                return { ...classification, context, source: entry.name };
            } catch (error) {
                const code = error instanceof Error ? error.message : "UNKNOWN_PROVIDER_ERROR";
                console.warn("AI_INTENT_PROVIDER_FALLBACK", entry.name, code.slice(0, 80));
            }
        }
        const source = this.providers.length > 0 ? "local-fallback" : "local";
        return { ...this.classifyLocally(context.message), context, source };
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

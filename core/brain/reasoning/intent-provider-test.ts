import { OpenAIResponsesIntentProvider } from "./intent-provider";
import { ReasoningEngine } from "./reasoning-engine";

async function run(): Promise<void> {
    let sentBody: Record<string, unknown> | undefined;
    const provider = new OpenAIResponsesIntentProvider({ apiKey: "sk-test", model: "test-model" }, async (input, init) => {
        if (input !== "https://api.openai.com/v1/responses") throw new Error("Provider used an unexpected endpoint");
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({
            status: "completed",
            output_text: JSON.stringify({ intent: "sales", confidence: 91 })
        }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const classified = await provider.classify("قیمت میز چنده؟");
    if (classified.intent !== "sales" || classified.confidence !== 91) throw new Error("Provider response was not parsed");
    if (sentBody?.store !== false) throw new Error("Provider requests must opt out of response storage");
    const input = sentBody?.input as Array<{ role: string; content: string }> | undefined;
    if (input?.length !== 1 || input[0].content !== "قیمت میز چنده؟") throw new Error("Provider received unexpected user context");
    const schema = (sentBody?.text as { format?: { schema?: { properties?: { intent?: { enum?: string[] } } } } })?.format?.schema;
    if (schema?.properties?.intent?.enum?.join(",") !== "sales,support,general") throw new Error("Intent schema did not constrain allowed labels");

    const invalidProvider = new OpenAIResponsesIntentProvider({ apiKey: "sk-test", model: "test-model" }, async () => new Response(JSON.stringify({
        status: "completed",
        output_text: JSON.stringify({ intent: "CREATE_OFFER", confidence: 99 })
    }), { status: 200 }));
    let unsafeIntentRejected = false;
    try {
        await invalidProvider.classify("make an offer");
    } catch {
        unsafeIntentRejected = true;
    }
    if (!unsafeIntentRejected) throw new Error("Provider accepted an unsupported action as an intent");

    const failingProvider = new OpenAIResponsesIntentProvider({ apiKey: "sk-test", model: "test-model" }, async () => new Response("", { status: 503 }));
    const fallback = await new ReasoningEngine(failingProvider).analyze({ tenantId: "tenant-a", userId: "user-a", message: "price for a desk", history: [] });
    if (fallback.intent !== "sales" || fallback.source !== "local-fallback") throw new Error("Reasoning engine did not fall back on provider failure");

    let placeholderProvider: OpenAIResponsesIntentProvider | undefined;
    placeholderProvider = OpenAIResponsesIntentProvider.fromEnvironment({ OPENAI_API_KEY: "your_api_key_here" } as NodeJS.ProcessEnv);
    if (placeholderProvider) throw new Error("README placeholder unexpectedly enabled the external provider");
    console.log("OPENAI INTENT PROVIDER TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

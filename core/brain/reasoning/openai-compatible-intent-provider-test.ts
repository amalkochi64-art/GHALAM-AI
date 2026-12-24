import { OpenAICompatibleIntentProvider } from "./openai-compatible-intent-provider";
import { ReasoningEngine } from "./reasoning-engine";

async function run(): Promise<void> {
    for (const provider of ["inferway", "malibu"] as const) {
        const expectedBase = provider === "inferway" ? "https://api.inferway.ai/v1" : "https://api.malibu.tech/v1";
        let requestBody: Record<string, unknown> | undefined;
        const client = new OpenAICompatibleIntentProvider({
            provider,
            apiKey: "test-key",
            model: "test-model",
            baseUrl: expectedBase
        }, async (url, init) => {
            if (url !== `${expectedBase}/chat/completions`) throw new Error("Unexpected provider endpoint");
            const headers = init?.headers as Record<string, string>;
            if (headers.authorization !== "Bearer test-key") throw new Error("Authorization header missing");
            requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            if (JSON.stringify(requestBody).includes("test-key")) throw new Error("API key leaked into request body");
            return new Response(JSON.stringify({
                choices: [{ message: { content: JSON.stringify({ intent: "sales", confidence: 93 }) } }]
            }), { status: 200, headers: { "content-type": "application/json" } });
        });
        const result = await client.classify("قیمت میز مدیریت چنده؟");
        if (result.intent !== "sales" || result.confidence !== 93) throw new Error(`${provider} response parsing failed`);
        const messages = requestBody?.messages as Array<{ role: string; content: string }> | undefined;
        if (messages?.length !== 2 || messages[1].content !== "قیمت میز مدیریت چنده؟") {
            throw new Error(`${provider} request payload is invalid`);
        }
    }

    const inferway = OpenAICompatibleIntentProvider.fromEnvironment("inferway", {
        INFERWAY_API_KEY: "inferway-test"
    } as NodeJS.ProcessEnv);
    if (!inferway) throw new Error("Inferway environment configuration was not loaded");
    const malibu = OpenAICompatibleIntentProvider.fromEnvironment("malibu", {
        MALIBU_API_KEY: "malibu-test"
    } as NodeJS.ProcessEnv);
    if (!malibu) throw new Error("Malibu environment configuration was not loaded");
    if (OpenAICompatibleIntentProvider.fromEnvironment("inferway", {
        INFERWAY_API_KEY: "your_api_key_here"
    } as NodeJS.ProcessEnv)) throw new Error("Inferway placeholder key enabled provider");

    const embeddedError = new OpenAICompatibleIntentProvider({
        provider: "inferway",
        apiKey: "test",
        model: "test",
        baseUrl: "https://api.inferway.ai/v1"
    }, async () => new Response(JSON.stringify({ error: { code: "upstream_timeout" } }), { status: 200 }));
    let embeddedErrorRejected = false;
    try { await embeddedError.classify("hello"); } catch { embeddedErrorRejected = true; }
    if (!embeddedErrorRejected) throw new Error("HTTP 200 embedded provider error was accepted");

    const unavailable = new OpenAICompatibleIntentProvider({
        provider: "malibu",
        apiKey: "test",
        model: "test",
        baseUrl: "https://api.malibu.tech/v1"
    }, async () => new Response("", { status: 503 }));
    const fallback = await new ReasoningEngine(unavailable).analyze({
        tenantId: "tenant-test",
        userId: "user-test",
        message: "قیمت میز",
        history: []
    });
    if (fallback.source !== "local-fallback" || fallback.intent !== "sales") {
        throw new Error("Provider failure did not safely use the existing local fallback");
    }
    console.log("INFERWAY / MALIBU PROVIDER TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

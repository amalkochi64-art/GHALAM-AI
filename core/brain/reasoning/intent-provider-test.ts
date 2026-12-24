import { ClaudeIntentProvider, GeminiIntentProvider, OpenAIResponsesIntentProvider } from "./intent-provider";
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

    const gemini = new GeminiIntentProvider({ apiKey: "gemini-test", model: "test-model" }, async (url, init) => {
        if (url !== "https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent") throw new Error("Unexpected Gemini endpoint");
        const headers = init?.headers as Record<string, string>;
        if (headers["x-goog-api-key"] !== "gemini-test") throw new Error("Gemini key header missing");
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (JSON.stringify(body).includes("gemini-test")) throw new Error("Gemini key leaked into body");
        return new Response(JSON.stringify({
            candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ intent: "sales", confidence: 94 }) }] } }]
        }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const geminiResult = await gemini.classify("قیمت صندلی چنده؟");
    if (geminiResult.intent !== "sales" || geminiResult.confidence !== 94) throw new Error("Gemini response was not parsed");
    const geminiEngineResult = await new ReasoningEngine(gemini).analyze({
        tenantId: "tenant-a", userId: "user-a", message: "قیمت صندلی", history: []
    });
    if (geminiEngineResult.source !== "gemini") throw new Error("Reasoning engine did not report Gemini as provider");
    const invalidGemini = new GeminiIntentProvider({ apiKey: "test", model: "test" }, async () => new Response(JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"intent":"DELETE_DATA","confidence":100}' }] } }]
    }), { status: 200 }));
    let invalidGeminiRejected = false;
    try { await invalidGemini.classify("unsafe"); } catch { invalidGeminiRejected = true; }
    if (!invalidGeminiRejected) throw new Error("Gemini accepted an unsupported intent");
    if (GeminiIntentProvider.fromEnvironment({ GEMINI_API_KEY: "your_api_key_here" } as NodeJS.ProcessEnv)) {
        throw new Error("Placeholder Gemini key unexpectedly enabled provider");
    }
    const claude = new ClaudeIntentProvider({
        apiKey: "claude-test",
        model: "claude-haiku-5-5",
        apiVersion: "2026-10-21"
    }, async (url, init) => {
        if (url !== "https://api.anthropic.com/v1/messages") throw new Error("Claude provider used an unexpected endpoint");
        const headers = init?.headers as Record<string, string>;
        if (headers["x-api-key"] !== "claude-test") throw new Error("Claude API key header missing");
        if (headers["anthropic-version"] !== "2026-10-21") throw new Error("Claude API version header missing");
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (body.model !== "claude-haiku-5-5" || body.max_tokens !== 128) throw new Error("Claude request configuration mismatch");
        if (JSON.stringify(body).includes("claude-test")) throw new Error("Claude API key leaked into request body");
        return new Response(JSON.stringify({
            content: [{ type: "text", text: JSON.stringify({ intent: "sales", confidence: 96 }) }]
        }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const claudeResult = await claude.classify("برای دفتر صندلی مدیریتی می‌خواهم");
    if (claudeResult.intent !== "sales" || claudeResult.confidence !== 96) throw new Error("Claude response was not parsed");
    const claudeEngineResult = await new ReasoningEngine(claude).analyze({
        tenantId: "tenant-a", userId: "user-a", message: "قیمت میز مدیریت", history: []
    });
    if (claudeEngineResult.source !== "claude") throw new Error("Reasoning engine did not report Claude as provider");

    const invalidClaude = new ClaudeIntentProvider({ apiKey: "test", model: "test" }, async () => new Response(JSON.stringify({
        content: [{ type: "text", text: '{"intent":"DELETE_DATA","confidence":100}' }]
    }), { status: 200 }));
    let invalidClaudeRejected = false;
    try { await invalidClaude.classify("unsafe"); } catch { invalidClaudeRejected = true; }
    if (!invalidClaudeRejected) throw new Error("Claude accepted an unsupported intent");

    if (ClaudeIntentProvider.fromEnvironment({ CLAUDE_API_KEY: "your_claude_api_key_here" } as NodeJS.ProcessEnv)) {
        throw new Error("Placeholder Claude key unexpectedly enabled provider");
    }
    console.log("AI INTENT PROVIDERS TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });

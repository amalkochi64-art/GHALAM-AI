import { randomUUID } from "node:crypto";
import { AIOrchestrator } from "../orchestrator/ai-orchestrator";
import { AIBrain } from "../brain/ai-brain";
import {
    TenantContext,
    assertTenantContext
} from "../tenant/tenant-context";
import { LearningEngine } from "../intelligence/learning-engine";
import { InMemoryLearningRepository } from "../intelligence/memory/in-memory-learning-repository";
import { PostgresLearningRepository } from "../intelligence/persistence/postgres-learning-repository";
import { getSharedDatabase } from "../database/shared-database";

export interface AIKernelInput {
    tenantId: string;
    userId?: string;
    message?: string;
    intent?: string;
    data?: unknown;
    tenantContext: TenantContext;
    /** Internal switch used by the HTTP API to capture learning after its business transaction commits. */
    recordLearning?: boolean;
}

export interface ApiLearningOutcomeInput {
    tenantContext: TenantContext;
    action: string;
    intent?: string;
    messageLength?: number;
    inputKeys?: readonly string[];
    outcome: "succeeded" | "failed";
    resultType?: string;
    resultKeys?: readonly string[];
}

function createDefaultLearningEngine(): LearningEngine {
    const usePostgres = process.env.GHALAM_LEARNING_PERSISTENCE === "postgres" ||
        (process.env.NODE_ENV === "production" && Boolean(process.env.DATABASE_URL));
    if (usePostgres && !process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED_FOR_PERSISTENT_LEARNING");
    const repository = usePostgres
        ? new PostgresLearningRepository(getSharedDatabase())
        : new InMemoryLearningRepository();

    // This runtime records evidence only. Proposal approval remains a separate,
    // explicitly authorized manager operation; learning never changes policy by itself.
    return new LearningEngine(repository, {
        canApprove: () => false
    });
}

function stableToken(value: string, fallback: string): string {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return normalized.replace(/[^a-z0-9:_-]/g, "_").slice(0, 120) || fallback;
}

function safeKeys(value: readonly string[] | undefined): string {
    return [...new Set((value ?? []).filter((item) => typeof item === "string"))]
        .sort()
        .slice(0, 40)
        .join(",");
}

export class AIKernel {
    private readonly orchestrator: AIOrchestrator;
    private readonly brain: AIBrain;
    private readonly learning: LearningEngine;

    constructor(learningEngine?: LearningEngine) {
        this.orchestrator = new AIOrchestrator();
        this.brain = new AIBrain();
        this.learning = learningEngine ?? createDefaultLearningEngine();

        console.log("GHALAM AI KERNEL INITIALIZED");
    }

    async run(input: AIKernelInput) {
        const tenantId = input.tenantId;
        const userId = input.userId ?? "anonymous-user";
        const message = input.message ?? "";
        const tenantContext = input.tenantContext;

        assertTenantContext(tenantContext, tenantId);

        const brainResult = message.trim().length > 0
            ? await this.brain.process(tenantId, userId, message, tenantContext)
            : {
                action: input.intent ?? "GENERAL_RESPONSE",
                confidence: 100,
                intent: input.intent ?? "unknown"
            };

        try {
            const result = await this.orchestrator.execute(brainResult.action, {
                ...(input.data && typeof input.data === "object" ? input.data : {}),
                tenantId,
                userId,
                tenantContext,
                message
            });

            if (input.recordLearning !== false) {
                await this.recordApiOutcome({
                    tenantContext,
                    action: brainResult.action,
                    intent: brainResult.intent,
                    messageLength: message.length,
                    inputKeys: input.data && typeof input.data === "object" ? Object.keys(input.data as Record<string, unknown>) : [],
                    outcome: "succeeded",
                    resultType: typeof result,
                    resultKeys: result && typeof result === "object" ? Object.keys(result as unknown as Record<string, unknown>) : []
                });
            }

            return {
                ...result,
                intent: brainResult.intent,
                confidence: brainResult.confidence
            };
        } catch (error) {
            if (input.recordLearning !== false) {
                await this.recordApiOutcome({
                    tenantContext,
                    action: brainResult.action,
                    intent: brainResult.intent,
                    messageLength: message.length,
                    inputKeys: input.data && typeof input.data === "object" ? Object.keys(input.data as Record<string, unknown>) : [],
                    outcome: "failed",
                    resultType: "error",
                    resultKeys: [error instanceof Error ? error.name : "UnknownError"]
                });
            }
            throw error;
        }
    }

    /** Persist a privacy-minimized outcome after the calling API transaction commits. */
    async recordApiOutcome(input: ApiLearningOutcomeInput): Promise<void> {
        try {
            assertTenantContext(input.tenantContext, input.tenantContext.tenantId);
            const action = stableToken(input.action, "general_response");
            const intent = stableToken(input.intent ?? "unknown", "unknown");
            const agentId = action.includes("sales") || action.includes("offer") ? "sales-agent" : "ghalam-ai-kernel";
            await this.learning.recordOutcome(input.tenantContext, {
                id: randomUUID(),
                agentId,
                capability: intent,
                learningSignalKey: `api:${action}`,
                outcome: input.outcome,
                inputSummary: [
                    `action=${action}`,
                    `intent=${intent}`,
                    `messageLength=${Math.max(0, Math.min(10_000, Number(input.messageLength) || 0))}`,
                    `inputKeys=${safeKeys(input.inputKeys)}`
                ].join(";"),
                outputSummary: [
                    `outcome=${input.outcome}`,
                    `resultType=${stableToken(input.resultType ?? "unknown", "unknown")}`,
                    `resultKeys=${safeKeys(input.resultKeys)}`
                ].join(";")
            });
        } catch (error) {
            // Learning is an auxiliary signal: a learning-store outage must never
            // convert a committed business operation into an API failure.
            const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
            console.warn("AI_LEARNING_CAPTURE_FAILED", code.slice(0, 120));
        }
    }

    async getConversationHistory(tenantId: string, userId: string, tenantContext: TenantContext) {
        assertTenantContext(tenantContext, tenantId);
        if (tenantContext.identityId !== userId) throw new Error("TENANT_IDENTITY_MISMATCH");
        return this.brain.memory.getUserMemory(userId, tenantId);
    }
}

import { AgentPlan, IntelligencePlanner, IntelligenceTask, ManagedAgent } from "../contracts";
import { CapabilityPlanner } from "./capability-planner";
import { redactSensitiveText } from "../redaction";

export interface StructuredPlannerModel {
    proposeAgent(input: {
        capability: string;
        goal: string;
        risk: string;
        sideEffect: string;
        candidates: Array<Pick<ManagedAgent, "id" | "name" | "description" | "capabilities" | "autonomy" | "maxAutonomousRisk">>;
    }): Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Model-assisted planner with strict candidate validation and a fail-safe deterministic fallback.
 * The model never receives raw task.input/customer records; only the minimum routing metadata.
 */
export class ModelAssistedPlanner implements IntelligencePlanner {
    constructor(
        private readonly model: StructuredPlannerModel,
        private readonly fallback: IntelligencePlanner = new CapabilityPlanner()
    ) {}

    async plan(task: IntelligenceTask, candidates: readonly ManagedAgent[]): Promise<AgentPlan> {
        try {
            const raw = await this.model.proposeAgent({
                capability: task.capability,
                goal: redactSensitiveText(task.goal, 500),
                risk: task.risk,
                sideEffect: task.sideEffect,
                candidates: candidates.map((agent) => ({
                    id: agent.id,
                    name: agent.name,
                    description: redactSensitiveText(agent.description, 300),
                    capabilities: [...agent.capabilities],
                    autonomy: agent.autonomy,
                    maxAutonomousRisk: agent.maxAutonomousRisk
                }))
            });

            if (!isRecord(raw) || typeof raw.agentId !== "string" || typeof raw.rationale !== "string" || typeof raw.confidence !== "number") {
                throw new Error("MODEL_PLAN_SCHEMA_INVALID");
            }
            if (!candidates.some((agent) => agent.id === raw.agentId)) {
                throw new Error("MODEL_SELECTED_AGENT_OUTSIDE_CANDIDATE_SET");
            }
            if (!Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) {
                throw new Error("MODEL_PLAN_CONFIDENCE_INVALID");
            }

            return {
                agentId: raw.agentId,
                rationale: redactSensitiveText(raw.rationale, 500),
                confidence: raw.confidence
            };
        } catch (error) {
            const fallback = await this.fallback.plan(task, candidates);
            const reason = error instanceof Error ? error.message : "MODEL_PLANNER_UNAVAILABLE";
            return {
                ...fallback,
                confidence: Math.min(fallback.confidence, 0.7),
                rationale: `SAFE_FALLBACK(${reason}): ${fallback.rationale}`
            };
        }
    }
}

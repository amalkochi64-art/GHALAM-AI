import { AgentPlan, IntelligencePlanner, IntelligenceTask, ManagedAgent } from "../contracts";

/** Deterministic fallback planner. Replace with a model-backed planner behind the same contract. */
export class CapabilityPlanner implements IntelligencePlanner {
    plan(task: IntelligenceTask, candidates: readonly ManagedAgent[]): AgentPlan {
        const candidatesForTask = candidates
            .filter((agent) => agent.enabled && agent.capabilities.includes(task.capability))
            .slice()
            .sort((a, b) => a.id.localeCompare(b.id));

        if (candidatesForTask.length === 0) throw new Error("NO_AGENT_SUPPORTS_REQUESTED_CAPABILITY");
        const selected = candidatesForTask[0];
        return {
            agentId: selected.id,
            rationale: `Selected ${selected.id} because it declares capability ${task.capability}.`,
            confidence: candidatesForTask.length === 1 ? 0.9 : 0.8
        };
    }
}

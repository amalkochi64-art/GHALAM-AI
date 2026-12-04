import { AgentAutonomy, IntelligenceRisk, ManagedAgent, TaskSideEffect } from "./contracts";

const RISK_ORDER: Record<IntelligenceRisk, number> = {
    low: 0,
    medium: 1,
    high: 2,
    critical: 3
};

export interface PolicyDecision {
    readonly allowedToRun: boolean;
    readonly requiresApproval: boolean;
    readonly reason: string;
}

export class IntelligencePolicy {
    constructor(private readonly minimumConfidence = 0.75) {
        if (!Number.isFinite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) {
            throw new Error("INVALID_MINIMUM_CONFIDENCE");
        }
    }

    evaluate(input: {
        agent: ManagedAgent;
        confidence: number;
        risk: IntelligenceRisk;
        sideEffect: TaskSideEffect;
    }): PolicyDecision {
        const { agent, confidence, risk, sideEffect } = input;

        if (!agent.enabled) {
            return { allowedToRun: false, requiresApproval: false, reason: "AGENT_DISABLED" };
        }
        if (agent.autonomy === "observe") {
            return { allowedToRun: false, requiresApproval: false, reason: "OBSERVE_ONLY_AGENT" };
        }

        const exceedsAutonomousRisk = RISK_ORDER[risk] > RISK_ORDER[agent.maxAutonomousRisk];
        const sensitiveSideEffect = sideEffect === "external" || sideEffect === "irreversible";
        const writesData = sideEffect === "internal-write";
        const lowConfidence = confidence < this.minimumConfidence;
        const requiresApproval =
            agent.autonomy === "approval-required" ||
            exceedsAutonomousRisk ||
            risk !== "low" ||
            sensitiveSideEffect ||
            writesData ||
            lowConfidence;

        return {
            allowedToRun: !requiresApproval,
            requiresApproval,
            reason: requiresApproval
                ? [
                    exceedsAutonomousRisk ? "RISK_ABOVE_AGENT_AUTONOMY" : "",
                    risk !== "low" ? "NON_LOW_RISK" : "",
                    sensitiveSideEffect ? "SENSITIVE_SIDE_EFFECT" : "",
                    writesData ? "DATA_WRITE" : "",
                    lowConfidence ? "LOW_PLAN_CONFIDENCE" : "",
                    agent.autonomy === "approval-required" ? "AGENT_REQUIRES_APPROVAL" : ""
                ].filter(Boolean).join("|")
                : "WITHIN_AUTONOMY_POLICY"
        };
    }
}

export function isAutonomyLevel(value: string): value is AgentAutonomy {
    return value === "observe" || value === "bounded" || value === "approval-required";
}

import { ManagedAgent } from "./contracts";

function requireText(value: string, field: string): void {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error(`${field.toUpperCase()}_REQUIRED`);
    }
}

export class AgentRegistry {
    private readonly agents = new Map<string, ManagedAgent>();

    register(agent: ManagedAgent): void {
        requireText(agent.id, "agentId");
        requireText(agent.name, "agentName");
        requireText(agent.version, "agentVersion");
        if (!Array.isArray(agent.capabilities) || agent.capabilities.length === 0) {
            throw new Error("AGENT_CAPABILITIES_REQUIRED");
        }
        if (this.agents.has(agent.id)) {
            throw new Error(`AGENT_ALREADY_REGISTERED:${agent.id}`);
        }

        if (agent.capabilities.some((item) => typeof item !== "string")) {
            throw new Error("AGENT_CAPABILITY_MUST_BE_A_STRING");
        }
        if (!["observe", "bounded", "approval-required"].includes(agent.autonomy)) {
            throw new Error("INVALID_AGENT_AUTONOMY");
        }
        if (!["low", "medium", "high", "critical"].includes(agent.maxAutonomousRisk)) {
            throw new Error("INVALID_AGENT_MAX_AUTONOMOUS_RISK");
        }
        if (typeof agent.enabled !== "boolean") throw new Error("AGENT_ENABLED_FLAG_REQUIRED");
        const capabilities = [...new Set(agent.capabilities.map((item) => item.trim()).filter(Boolean))];
        if (capabilities.length === 0) {
            throw new Error("AGENT_CAPABILITIES_REQUIRED");
        }

        this.agents.set(agent.id, Object.freeze({
            ...agent,
            capabilities: Object.freeze(capabilities)
        }));
    }

    get(agentId: string): ManagedAgent | undefined {
        return this.agents.get(agentId);
    }

    setEnabled(agentId: string, enabled: boolean): ManagedAgent {
        if (typeof enabled !== "boolean") throw new Error("AGENT_ENABLED_FLAG_REQUIRED");
        const current = this.agents.get(agentId);
        if (!current) throw new Error(`AGENT_NOT_FOUND:${agentId}`);
        const updated = Object.freeze({ ...current, enabled });
        this.agents.set(agentId, updated);
        return updated;
    }

    list(): ManagedAgent[] {
        return [...this.agents.values()];
    }

    findByCapability(capability: string): ManagedAgent[] {
        const normalized = capability.trim().toLowerCase();
        if (!normalized) return [];
        return this.list().filter((agent) =>
            agent.enabled && agent.capabilities.some((item) => item.toLowerCase() === normalized)
        );
    }
}

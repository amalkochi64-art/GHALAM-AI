import { ApprovalGateway } from "../contracts";

/** Test adapter only. Production must use the existing ApprovalService with tenant/RBAC checks. */
export class InMemoryApprovalGateway implements ApprovalGateway {
    private sequence = 0;
    readonly requests: Array<{
        approvalId: string;
        tenantId: string;
        requestId: string;
        actorId: string;
        agentId: string;
        reason: string;
        risk: string;
    }> = [];

    requestApproval(input: {
        tenantId: string;
        requestId: string;
        actorId: string;
        agentId: string;
        reason: string;
        risk: "low" | "medium" | "high" | "critical";
    }): { approvalId: string } {
        this.sequence += 1;
        const approvalId = `approval-${this.sequence}`;
        this.requests.push({ ...input, approvalId });
        return { approvalId };
    }
}

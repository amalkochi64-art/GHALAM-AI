import { ApprovalRequest } from "./approval-request";

export class ApprovalEngine {
    private requests: ApprovalRequest[] = [];

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
            throw new Error("A valid tenantId is required");
        }
    }

    request(tenantId: string, action: string): ApprovalRequest {
        this.requireTenant(tenantId);
        if (typeof action !== "string" || action.trim().length === 0) {
            throw new Error("A valid approval action is required");
        }
        const request: ApprovalRequest = {
            id: `approval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            tenantId,
            action,
            approved: false,
            createdAt: new Date()
        };
        this.requests.push(request);
        return { ...request };
    }

    approve(tenantId: string, id: string): ApprovalRequest | undefined {
        this.requireTenant(tenantId);
        const request = this.requests.find(item => item.tenantId === tenantId && item.id === id);
        if (!request) return undefined;
        request.approved = true;
        return { ...request };
    }

    list(tenantId: string): ApprovalRequest[] {
        this.requireTenant(tenantId);
        return this.requests.filter(item => item.tenantId === tenantId).map(item => ({ ...item }));
    }
}

import { ApprovalRequest } from "./approval-request";
import { PostgresApprovalStore } from "../../database/postgres-approval-store";
import { getSharedDatabase } from "../../database/shared-database";

export class ApprovalEngine {
    private readonly requests: ApprovalRequest[] = [];
    private readonly postgres?: PostgresApprovalStore;

    constructor() {
        if (process.env.DATABASE_URL) this.postgres = new PostgresApprovalStore(getSharedDatabase());
    }

    async request(tenantId: string, action: string): Promise<ApprovalRequest> {
        this.requireTenant(tenantId);
        if (typeof action !== "string" || action.trim().length === 0) throw new Error("A valid approval action is required");
        const request: ApprovalRequest = {
            id: `approval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            tenantId,
            action,
            approved: false,
            createdAt: new Date()
        };
        if (this.postgres) return this.postgres.create(request);
        this.requests.push(request);
        return { ...request };
    }

    async approve(tenantId: string, id: string, approvedBy: string): Promise<ApprovalRequest | undefined> {
        this.requireTenant(tenantId);
        if (typeof approvedBy !== "string" || !approvedBy.trim()) throw new Error("APPROVER_ID_REQUIRED");
        if (this.postgres) return this.postgres.approve(tenantId, id, approvedBy);
        if (typeof id !== "string" || !id.trim() || id.length > 128) {
            throw new Error("APPROVAL_ID_INVALID");
        }

        const request = this.requests.find(item => item.tenantId === tenantId && item.id === id);
        if (!request) return undefined;
        if (request.approved) throw new Error("APPROVAL_ALREADY_APPROVED");

        request.approved = true;
        request.approvedBy = approvedBy.trim();
        request.approvedAt = new Date();
        return { ...request };
    }

    async list(tenantId: string): Promise<ApprovalRequest[]> {
        this.requireTenant(tenantId);
        if (this.postgres) return this.postgres.list(tenantId);
        return this.requests.filter(item => item.tenantId === tenantId).map(item => ({ ...item }));
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) throw new Error("A valid tenantId is required");
    }
}

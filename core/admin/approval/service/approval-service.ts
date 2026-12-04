import { ApprovalEngine } from "../approval-engine";

export class ApprovalService {
    constructor(private readonly engine = new ApprovalEngine()) {}

    requestApproval(tenantId: string, action: string) {
        return this.engine.request(tenantId, action);
    }

    approve(tenantId: string, id: string, approvedBy: string) {
        return this.engine.approve(tenantId, id, approvedBy);
    }

    list(tenantId: string) {
        return this.engine.list(tenantId);
    }
}

export const sharedApprovalService = new ApprovalService();

import { ApprovalEngine } from "../approval-engine";

export class ApprovalService {
    constructor(private engine = new ApprovalEngine()) {}

    requestApproval(tenantId: string, action: string) {
        return this.engine.request(tenantId, action);
    }

    approve(tenantId: string, id: string) {
        return this.engine.approve(tenantId, id);
    }

    list(tenantId: string) {
        return this.engine.list(tenantId);
    }
}

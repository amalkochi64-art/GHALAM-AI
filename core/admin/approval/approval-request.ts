export interface ApprovalRequest {
    id: string;
    tenantId: string;
    action: string;
    approved: boolean;
    createdAt: Date;
    approvedBy?: string;
    approvedAt?: Date;
}

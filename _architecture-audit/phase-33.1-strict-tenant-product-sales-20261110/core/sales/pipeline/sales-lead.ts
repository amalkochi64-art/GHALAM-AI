export interface SalesLead {
    tenantId?: string;
    id: string;
    customerId: string;
    stage: string;
    value: number;
    createdAt: Date;
}
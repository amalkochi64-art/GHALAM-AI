import { SalesLead } from "./sales-lead";
import { PostgresSalesPipeline } from "../../database/postgres-sales-pipeline";
import { getSharedDatabase } from "../../database/shared-database";

export class SalesPipeline {
    private readonly leadsByTenant = new Map<string, SalesLead[]>();
    private readonly postgres?: PostgresSalesPipeline;

    constructor() {
        if (process.env.DATABASE_URL) this.postgres = new PostgresSalesPipeline(getSharedDatabase());
    }

    async create(lead: SalesLead): Promise<SalesLead> {
        if (typeof lead.tenantId !== "string" || !lead.tenantId.trim() || !lead.id?.trim()) {
            throw new Error("SALES_LEAD_TENANT_AND_ID_REQUIRED");
        }
        if (
            typeof lead.customerId !== "string" || !lead.customerId.trim() ||
            typeof lead.stage !== "string" || !lead.stage.trim() ||
            !Number.isFinite(lead.value) || lead.value < 0 ||
            !(lead.createdAt instanceof Date) || !Number.isFinite(lead.createdAt.getTime())
        ) {
            throw new Error("SALES_LEAD_INVALID");
        }
        if (this.postgres) return this.postgres.create(lead);

        const tenantLeads = this.leadsByTenant.get(lead.tenantId) ?? [];
        if (tenantLeads.some(existing => existing.id === lead.id)) throw new Error("SALES_LEAD_ID_ALREADY_EXISTS");
        const saved = { ...lead, createdAt: new Date(lead.createdAt) };
        tenantLeads.push(saved);
        this.leadsByTenant.set(lead.tenantId, tenantLeads);
        return { ...saved, createdAt: new Date(saved.createdAt) };
    }

    async move(id: string, stage: string, tenantId: string): Promise<SalesLead | undefined> {
        this.requireTenant(tenantId);
        if (this.postgres) return this.postgres.move(id, stage, tenantId);
        const lead = this.leadsByTenant.get(tenantId)?.find(candidate => candidate.id === id);
        if (!lead) return undefined;
        lead.stage = stage;
        return { ...lead, createdAt: new Date(lead.createdAt) };
    }

    async find(id: string, tenantId: string): Promise<SalesLead | undefined> {
        this.requireTenant(tenantId);
        if (typeof id !== "string" || !id.trim()) throw new Error("SALES_LEAD_ID_REQUIRED");
        if (this.postgres) return this.postgres.find(id, tenantId);
        const lead = this.leadsByTenant.get(tenantId)?.find(candidate => candidate.id === id);
        return lead ? { ...lead, createdAt: new Date(lead.createdAt) } : undefined;
    }

    async list(tenantId: string): Promise<SalesLead[]> {
        this.requireTenant(tenantId);
        if (this.postgres) return this.postgres.list(tenantId);
        return (this.leadsByTenant.get(tenantId) ?? []).map(lead => ({ ...lead, createdAt: new Date(lead.createdAt) }));
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim()) throw new Error("SALES_LEAD_TENANT_REQUIRED");
    }
}

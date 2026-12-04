import { SalesLead } from "./sales-lead";

export type TenantSalesLead = SalesLead & { tenantId: string };

export class SalesPipeline {
    private readonly leadsByTenant = new Map<string, TenantSalesLead[]>();

    create(lead: SalesLead): TenantSalesLead {
        const tenantId = lead.tenantId ?? "default";

        if (!tenantId.trim() || !lead.id.trim()) {
            throw new Error("SALES_LEAD_TENANT_AND_ID_REQUIRED");
        }

        const tenantLeads = this.leadsByTenant.get(tenantId) ?? [];

        if (tenantLeads.some((existing) => existing.id === lead.id)) {
            throw new Error("SALES_LEAD_ID_ALREADY_EXISTS");
        }

        const storedLead: TenantSalesLead = { ...lead, tenantId };
        tenantLeads.push(storedLead);
        this.leadsByTenant.set(tenantId, tenantLeads);
        return storedLead;
    }

    move(
        id: string,
        stage: string,
        tenantId = "default"
    ): TenantSalesLead | undefined {
        const lead = this.leadsByTenant.get(tenantId)?.find(
            (candidate) => candidate.id === id
        );

        if (lead) {
            lead.stage = stage;
        }

        return lead;
    }

    list(tenantId = "default"): TenantSalesLead[] {
        return [...(this.leadsByTenant.get(tenantId) ?? [])];
    }
}
import { SalesLead } from "./sales-lead";

export class SalesPipeline {
    private readonly leadsByTenant = new Map<string, SalesLead[]>();

    create(lead: SalesLead): SalesLead {
        if (typeof lead.tenantId !== "string" || !lead.tenantId.trim() || !lead.id.trim()) {
            throw new Error("SALES_LEAD_TENANT_AND_ID_REQUIRED");
        }

        const tenantLeads = this.leadsByTenant.get(lead.tenantId) ?? [];

        if (tenantLeads.some((existing) => existing.id === lead.id)) {
            throw new Error("SALES_LEAD_ID_ALREADY_EXISTS");
        }

        tenantLeads.push(lead);
        this.leadsByTenant.set(lead.tenantId, tenantLeads);
        return lead;
    }

    move(
        id: string,
        stage: string,
        tenantId: string
    ): SalesLead | undefined {
        if (typeof tenantId !== "string" || !tenantId.trim()) {
            throw new Error("SALES_LEAD_TENANT_REQUIRED");
        }

        const lead = this.leadsByTenant.get(tenantId)?.find(
            (candidate) => candidate.id === id
        );

        if (lead) {
            lead.stage = stage;
        }

        return lead;
    }

    list(tenantId: string): SalesLead[] {
        if (typeof tenantId !== "string" || !tenantId.trim()) {
            throw new Error("SALES_LEAD_TENANT_REQUIRED");
        }

        return [...(this.leadsByTenant.get(tenantId) ?? [])];
    }
}
import {
    CreateTenantInput,
    Tenant,
    UpdateTenantInput
} from "./tenant-model";

export class TenantService {

    private readonly tenants = new Map<string, Tenant>();

    create(input: CreateTenantInput): Tenant {
        if (this.tenants.has(input.id)) {
            throw new Error(`Tenant already exists: ${input.id}`);
        }

        const now = new Date();

        const tenant: Tenant = {
            id: input.id,
            name: input.name,
            slug: input.slug,
            status: "active",
            createdAt: now,
            updatedAt: now
        };

        this.tenants.set(tenant.id, tenant);

        return tenant;
    }

    get(tenantId: string): Tenant | undefined {
        return this.tenants.get(tenantId);
    }

    update(
        tenantId: string,
        input: UpdateTenantInput
    ): Tenant {
        const current = this.tenants.get(tenantId);

        if (!current) {
            throw new Error(`Tenant not found: ${tenantId}`);
        }

        const updated: Tenant = {
            ...current,
            name: input.name ?? current.name,
            slug: input.slug ?? current.slug,
            status: input.status ?? current.status,
            updatedAt: new Date()
        };

        this.tenants.set(tenantId, updated);

        return updated;
    }

    archive(tenantId: string): Tenant {
        return this.update(tenantId, {
            status: "archived"
        });
    }

    isActive(tenantId: string): boolean {
        return this.get(tenantId)?.status === "active";
    }
}
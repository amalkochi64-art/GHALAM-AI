export type TenantStatus = "active" | "inactive" | "archived";

export interface Tenant {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly status: TenantStatus;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

export interface CreateTenantInput {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
}

export interface UpdateTenantInput {
    readonly name?: string;
    readonly slug?: string;
    readonly status?: TenantStatus;
}
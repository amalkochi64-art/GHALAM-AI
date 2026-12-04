export type IdentityStatus = "active" | "inactive" | "archived";

export interface Identity {
    readonly id: string;
    readonly username: string;
    readonly displayName: string;
    readonly status: IdentityStatus;
    readonly tenantIds: readonly string[];
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

export interface CreateIdentityInput {
    readonly id: string;
    readonly username: string;
    readonly displayName: string;
    readonly tenantIds?: readonly string[];
}

export interface UpdateIdentityInput {
    readonly displayName?: string;
    readonly status?: IdentityStatus;
    readonly tenantIds?: readonly string[];
}
export interface TenantContext {
    readonly tenantId: string;
    readonly identityId: string;
}

export function createTenantContext(
    tenantId: string,
    identityId: string
): TenantContext {
    if (!tenantId || !identityId) {
        throw new Error("tenantId and identityId are required");
    }

    return {
        tenantId,
        identityId
    };
}

export function assertTenantContext(
    context: TenantContext,
    expectedTenantId: string
): void {
    if (!context) {
        throw new Error("Tenant context is required");
    }

    if (!expectedTenantId) {
        throw new Error("Expected tenantId is required");
    }

    if (context.tenantId !== expectedTenantId) {
        throw new Error(
            `TENANT_ISOLATION_VIOLATION: context tenant ${context.tenantId} does not match expected tenant ${expectedTenantId}`
        );
    }
}
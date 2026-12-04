import {
    CreateIdentityInput,
    Identity,
    UpdateIdentityInput
} from "./identity-model";

export class IdentityService {

    private readonly identities = new Map<string, Identity>();

    create(input: CreateIdentityInput): Identity {
        if (this.identities.has(input.id)) {
            throw new Error(`Identity already exists: ${input.id}`);
        }

        const now = new Date();

        const identity: Identity = {
            id: input.id,
            username: input.username,
            displayName: input.displayName,
            status: "active",
            tenantIds: [...(input.tenantIds ?? [])],
            createdAt: now,
            updatedAt: now
        };

        this.identities.set(identity.id, identity);

        return identity;
    }

    get(identityId: string): Identity | undefined {
        return this.identities.get(identityId);
    }

    update(
        identityId: string,
        input: UpdateIdentityInput
    ): Identity {
        const current = this.identities.get(identityId);

        if (!current) {
            throw new Error(`Identity not found: ${identityId}`);
        }

        const updated: Identity = {
            ...current,
            displayName: input.displayName ?? current.displayName,
            status: input.status ?? current.status,
            tenantIds: input.tenantIds
                ? [...input.tenantIds]
                : [...current.tenantIds],
            updatedAt: new Date()
        };

        this.identities.set(identityId, updated);

        return updated;
    }

    attachTenant(
        identityId: string,
        tenantId: string
    ): Identity {
        const current = this.get(identityId);

        if (!current) {
            throw new Error(`Identity not found: ${identityId}`);
        }

        if (current.tenantIds.includes(tenantId)) {
            return current;
        }

        return this.update(identityId, {
            tenantIds: [...current.tenantIds, tenantId]
        });
    }

    detachTenant(
        identityId: string,
        tenantId: string
    ): Identity {
        const current = this.get(identityId);

        if (!current) {
            throw new Error(`Identity not found: ${identityId}`);
        }

        return this.update(identityId, {
            tenantIds: current.tenantIds.filter(
                id => id !== tenantId
            )
        });
    }

    canAccessTenant(
        identityId: string,
        tenantId: string
    ): boolean {
        const identity = this.get(identityId);

        if (!identity) {
            return false;
        }

        if (identity.status !== "active") {
            return false;
        }

        return identity.tenantIds.includes(tenantId);
    }
}
import { randomUUID } from "node:crypto";
import { CustomerRepository } from "../../database/repository/customer-repository";

export interface CreateCustomerProfileInput {
    name: string;
    phone?: string;
    email?: string;
}

export class CustomerProfileService {
    constructor(private readonly repo = new CustomerRepository()) {}

    async createProfile(tenantId: string, data: CreateCustomerProfileInput) {
        if (typeof tenantId !== "string" || !tenantId.trim()) throw new Error("A valid tenantId is required");
        if (typeof data?.name !== "string" || !data.name.trim() || data.name.length > 256) throw new Error("CUSTOMER_NAME_INVALID");
        if (data.phone !== undefined && (typeof data.phone !== "string" || data.phone.length > 64)) throw new Error("CUSTOMER_PHONE_INVALID");
        if (data.email !== undefined && (typeof data.email !== "string" || data.email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))) throw new Error("CUSTOMER_EMAIL_INVALID");

        return this.repo.create({
            tenantId,
            id: randomUUID(),
            name: data.name.trim(),
            ...(data.phone?.trim() && { phone: data.phone.trim() }),
            ...(data.email?.trim() && { email: data.email.trim().toLowerCase() }),
            score: 0,
            createdAt: new Date()
        });
    }

    getProfile(tenantId: string, id: string) {
        return this.repo.find(tenantId, id);
    }

    listProfiles(tenantId: string) {
        return this.repo.list(tenantId);
    }
}

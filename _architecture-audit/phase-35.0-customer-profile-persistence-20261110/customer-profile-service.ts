import { CustomerRepository } from "../../database/repository/customer-repository";

export class CustomerProfileService {
    constructor(private repo = new CustomerRepository()) {}

    createProfile(tenantId: string, data: Omit<Parameters<CustomerRepository["create"]>[0], "tenantId" | "score" | "createdAt">) {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
            throw new Error("A valid tenantId is required");
        }
        return this.repo.create({
            ...data,
            tenantId,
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

export interface Customer {
    tenantId: string;
    id: string;
    name: string;
    phone?: string;
    email?: string;
    score: number;
    createdAt: Date;
}

export class CustomerRepository {
    private customers: Customer[] = [];

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
            throw new Error("A valid tenantId is required");
        }
    }

    create(customer: Customer): Customer {
        this.requireTenant(customer?.tenantId);
        if (typeof customer.id !== "string" || customer.id.trim().length === 0) {
            throw new Error("A valid customer id is required");
        }
        if (this.customers.some(item => item.tenantId === customer.tenantId && item.id === customer.id)) {
            throw new Error("Customer already exists for this tenant");
        }
        this.customers.push({ ...customer });
        return { ...customer };
    }

    find(tenantId: string, id: string): Customer | undefined {
        this.requireTenant(tenantId);
        const customer = this.customers.find(item => item.tenantId === tenantId && item.id === id);
        return customer ? { ...customer } : undefined;
    }

    list(tenantId: string): Customer[] {
        this.requireTenant(tenantId);
        return this.customers.filter(item => item.tenantId === tenantId).map(item => ({ ...item }));
    }
}

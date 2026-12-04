import { PostgresCustomerRepository } from "../postgres-customer-repository";
import { getSharedDatabase } from "../shared-database";

export interface Customer {
    tenantId: string;
    id: string;
    name: string;
    phone?: string;
    email?: string;
    score: number;
    createdAt: Date;
}

export interface CustomerRepositoryOptions {
    /**
     * "auto" (default) uses PostgreSQL when DATABASE_URL is configured.
     * "memory" always uses the isolated in-process store for unit tests.
     * "postgres" explicitly requires and uses the configured PostgreSQL database.
     */
    persistence?: "auto" | "memory" | "postgres";
}

export class CustomerRepository {
    private readonly customers: Customer[] = [];
    private readonly postgres?: PostgresCustomerRepository;

    constructor(options: CustomerRepositoryOptions = {}) {
        const persistence = options.persistence ?? "auto";
        if (persistence === "postgres" && !process.env.DATABASE_URL) {
            throw new Error("DATABASE_URL_REQUIRED");
        }
        if (persistence === "postgres" || (persistence === "auto" && Boolean(process.env.DATABASE_URL))) {
            this.postgres = new PostgresCustomerRepository(getSharedDatabase());
        }
    }

    async create(customer: Customer): Promise<Customer> {
        this.requireTenant(customer?.tenantId);
        if (!customer.id?.trim() || !customer.name?.trim()) throw new Error("CUSTOMER_REQUIRED_FIELDS");
        if (this.postgres) return this.postgres.create(customer);
        if (this.customers.some(item => item.tenantId === customer.tenantId && item.id === customer.id)) {
            throw new Error("CUSTOMER_ID_ALREADY_EXISTS");
        }
        const stored = { ...customer, createdAt: new Date(customer.createdAt) };
        this.customers.push(stored);
        return { ...stored, createdAt: new Date(stored.createdAt) };
    }

    async find(tenantId: string, id: string): Promise<Customer | undefined> {
        this.requireTenant(tenantId);
        if (this.postgres) return this.postgres.find(tenantId, id);
        const customer = this.customers.find(item => item.tenantId === tenantId && item.id === id);
        return customer ? { ...customer, createdAt: new Date(customer.createdAt) } : undefined;
    }

    async list(tenantId: string): Promise<Customer[]> {
        this.requireTenant(tenantId);
        if (this.postgres) return this.postgres.list(tenantId);
        return this.customers.filter(item => item.tenantId === tenantId).map(item => ({ ...item, createdAt: new Date(item.createdAt) }));
    }

    private requireTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0) throw new Error("A valid tenantId is required");
    }
}

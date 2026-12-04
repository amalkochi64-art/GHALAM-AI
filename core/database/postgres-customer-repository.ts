import { QueryResultRow } from "pg";
import type { Customer } from "./repository/customer-repository";
import { PostgresDatabase } from "./postgres-database";

interface CustomerRow extends QueryResultRow {
    payload: Customer;
}

export class PostgresCustomerRepository {
    constructor(private readonly database: PostgresDatabase) {}

    async create(customer: Customer): Promise<Customer> {
        this.validateTenant(customer?.tenantId);
        if (!customer.id?.trim() || !customer.name?.trim()) throw new Error("CUSTOMER_REQUIRED_FIELDS");
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, customer.tenantId);
            const result = await client.query<CustomerRow>(
                "INSERT INTO customers (tenant_id, id, payload, created_at) VALUES ($1, $2, $3::jsonb, $4) RETURNING payload",
                [customer.tenantId, customer.id, JSON.stringify(customer), customer.createdAt]
            );
            return this.fromRow(result.rows[0]);
        });
    }

    async find(tenantId: string, id: string): Promise<Customer | undefined> {
        this.validateTenant(tenantId);
        const result = await this.database.query<CustomerRow>("SELECT payload FROM customers WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
        return result.rows[0] ? this.fromRow(result.rows[0]) : undefined;
    }

    async list(tenantId: string): Promise<Customer[]> {
        this.validateTenant(tenantId);
        const result = await this.database.query<CustomerRow>("SELECT payload FROM customers WHERE tenant_id = $1 ORDER BY created_at DESC, id", [tenantId]);
        return result.rows.map(row => this.fromRow(row));
    }

    private fromRow(row: CustomerRow): Customer {
        return { ...row.payload, createdAt: new Date(row.payload.createdAt) };
    }

    private validateTenant(tenantId: string): void {
        if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 128) throw new Error("TENANT_ID_INVALID");
    }
}

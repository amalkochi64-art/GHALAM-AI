import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";

export interface DatabaseOptions {
    connectionString: string;
    maxConnections?: number;
    connectionTimeoutMillis?: number;
    ssl?: boolean;
}

const DATABASE_MIGRATION_1 = `
CREATE TABLE tenant_registry (
    tenant_id text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    price numeric(18, 2) NOT NULL CHECK (price >= 0),
    stock integer NOT NULL CHECK (stock >= 0),
    is_sample boolean NOT NULL DEFAULT false,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX products_tenant_category_idx ON products (tenant_id, category);
CREATE INDEX products_tenant_name_idx ON products (tenant_id, lower(name));

CREATE TABLE sales_leads (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    customer_id text NOT NULL,
    stage text NOT NULL,
    value numeric(18, 2) NOT NULL CHECK (value >= 0),
    created_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX sales_leads_tenant_stage_created_idx ON sales_leads (tenant_id, stage, created_at DESC);
CREATE INDEX sales_leads_tenant_customer_idx ON sales_leads (tenant_id, customer_id);

CREATE TABLE customers (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE TABLE knowledge_items (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    content text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX knowledge_items_tenant_created_idx ON knowledge_items (tenant_id, created_at DESC);

CREATE TABLE approval_requests (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    action text NOT NULL,
    approved boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL,
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX approval_requests_tenant_pending_idx ON approval_requests (tenant_id, approved, created_at);

CREATE TABLE memory_documents (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    kind text NOT NULL,
    content text NOT NULL,
    embedding real[],
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX memory_documents_tenant_kind_idx ON memory_documents (tenant_id, kind);
`;

export class PostgresDatabase {
    private readonly pool: Pool;

    constructor(options: DatabaseOptions) {
        let parsed: URL;
        try {
            parsed = new URL(options.connectionString);
        } catch {
            throw new Error("DATABASE_URL_INVALID");
        }
        if (!(["postgres:", "postgresql:"].includes(parsed.protocol)) || !parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
            throw new Error("DATABASE_URL_INVALID");
        }

        this.pool = new Pool({
            connectionString: options.connectionString,
            max: options.maxConnections ?? 10,
            connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
            idleTimeoutMillis: 30_000,
            allowExitOnIdle: false,
            ...(options.ssl && { ssl: { rejectUnauthorized: true } })
        });
    }

    static fromEnvironment(env: NodeJS.ProcessEnv = process.env): PostgresDatabase {
        const connectionString = env.DATABASE_URL;
        if (!connectionString) throw new Error("DATABASE_URL_REQUIRED");
        const maxConnections = env.DATABASE_POOL_MAX ? Number(env.DATABASE_POOL_MAX) : undefined;
        if (maxConnections !== undefined && (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 100)) {
            throw new Error("DATABASE_POOL_MAX_INVALID");
        }
        const ssl = env.DATABASE_SSL === "true" || (env.NODE_ENV === "production" && env.DATABASE_SSL !== "false");
        return new PostgresDatabase({ connectionString, maxConnections, ssl });
    }

    query<Row extends QueryResultRow = QueryResultRow>(sql: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
        return this.pool.query<Row>(sql, [...values]);
    }

    async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
        const client = await this.pool.connect();
        let transactionOpen = false;
        try {
            await client.query("BEGIN");
            transactionOpen = true;
            const result = await operation(client);
            await client.query("COMMIT");
            transactionOpen = false;
            return result;
        } catch (error) {
            if (transactionOpen) {
                try {
                    await client.query("ROLLBACK");
                } catch {
                    // Preserve the operation error; the pool will discard broken clients.
                }
            }
            throw error;
        } finally {
            client.release();
        }
    }

    async migrate(): Promise<void> {
        await this.transaction(async client => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ghalam-ai-schema-migrations"]);
            await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
                version integer PRIMARY KEY,
                applied_at timestamptz NOT NULL DEFAULT now()
            )`);
            const applied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [1]);
            if (applied.rowCount) return;
            await client.query(DATABASE_MIGRATION_1);
            await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [1]);
        });
    }

    async ensureTenant(client: PoolClient, tenantId: string): Promise<void> {
        if (typeof tenantId !== "string" || tenantId.trim().length === 0 || tenantId.length > 128) {
            throw new Error("TENANT_ID_INVALID");
        }
        await client.query("INSERT INTO tenant_registry (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING", [tenantId]);
    }

    async isHealthy(): Promise<boolean> {
        try {
            const result = await this.pool.query<{ ok: number }>("SELECT 1 AS ok");
            return result.rows[0]?.ok === 1;
        } catch {
            return false;
        }
    }

    async close(): Promise<void> {
        await this.pool.end();
    }
}

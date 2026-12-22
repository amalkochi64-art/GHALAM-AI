import { AsyncLocalStorage } from "node:async_hooks";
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

const DATABASE_MIGRATION_6 = `
CREATE TABLE IF NOT EXISTS ai_experiences (
    tenant_id text NOT NULL,
    id text NOT NULL,
    actor_id text NOT NULL,
    agent_id text NOT NULL,
    capability text NOT NULL,
    learning_signal_key text,
    outcome text NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
    feedback_score numeric(4, 3) CHECK (feedback_score IS NULL OR (feedback_score >= 0 AND feedback_score <= 1)),
    feedback_note text,
    input_summary text NOT NULL,
    output_summary text NOT NULL,
    recorded_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS ai_experiences_tenant_signal_time_idx
    ON ai_experiences (tenant_id, learning_signal_key, recorded_at DESC);
CREATE INDEX IF NOT EXISTS ai_experiences_tenant_agent_time_idx
    ON ai_experiences (tenant_id, agent_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS ai_learning_proposals (
    tenant_id text NOT NULL,
    id text NOT NULL,
    signal_key text NOT NULL,
    recommendation text NOT NULL,
    evidence_experience_ids jsonb NOT NULL,
    support_count integer NOT NULL CHECK (support_count >= 3),
    average_feedback_score numeric(4, 3) CHECK (average_feedback_score IS NULL OR (average_feedback_score >= 0 AND average_feedback_score <= 1)),
    status text NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected', 'retired')),
    approved_by text,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_pending_signal_idx
    ON ai_learning_proposals (tenant_id, signal_key)
    WHERE status = 'proposed';
CREATE INDEX IF NOT EXISTS ai_learning_proposals_tenant_status_time_idx
    ON ai_learning_proposals (tenant_id, status, updated_at DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ai_experiences_tenant_registry_fk'
          AND conrelid = 'ai_experiences'::regclass
    ) THEN
        IF EXISTS (
            SELECT 1 FROM ai_experiences ae
            LEFT JOIN tenant_registry tr ON tr.tenant_id = ae.tenant_id
            WHERE tr.tenant_id IS NULL
        ) THEN
            RAISE EXCEPTION 'AI_EXPERIENCES_ORPHAN_TENANT_REFERENCE' USING ERRCODE = '23503';
        END IF;
        ALTER TABLE ai_experiences
            ADD CONSTRAINT ai_experiences_tenant_registry_fk
            FOREIGN KEY (tenant_id) REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ai_learning_proposals_tenant_registry_fk'
          AND conrelid = 'ai_learning_proposals'::regclass
    ) THEN
        IF EXISTS (
            SELECT 1 FROM ai_learning_proposals alp
            LEFT JOIN tenant_registry tr ON tr.tenant_id = alp.tenant_id
            WHERE tr.tenant_id IS NULL
        ) THEN
            RAISE EXCEPTION 'AI_LEARNING_PROPOSALS_ORPHAN_TENANT_REFERENCE' USING ERRCODE = '23503';
        END IF;
        ALTER TABLE ai_learning_proposals
            ADD CONSTRAINT ai_learning_proposals_tenant_registry_fk
            FOREIGN KEY (tenant_id) REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE;
    END IF;
END $$;
`;

const DATABASE_MIGRATION_7 = `
CREATE TABLE IF NOT EXISTS sales_orders (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    customer_id text NOT NULL,
    lead_id text,
    actor_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('confirmed')),
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    total numeric(18, 2) NOT NULL CHECK (total >= 0),
    created_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, request_key),
    FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, lead_id) REFERENCES sales_leads(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS sales_orders_tenant_customer_created_idx
    ON sales_orders (tenant_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_orders_tenant_created_idx
    ON sales_orders (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sales_order_items (
    tenant_id text NOT NULL,
    order_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    product_id text NOT NULL,
    product_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    unit_price numeric(18, 2) NOT NULL CHECK (unit_price >= 0),
    line_total numeric(18, 2) NOT NULL CHECK (line_total >= 0),
    PRIMARY KEY (tenant_id, order_id, line_number),
    FOREIGN KEY (tenant_id, order_id) REFERENCES sales_orders(tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS sales_order_items_tenant_product_idx
    ON sales_order_items (tenant_id, product_id);
`;

const DATABASE_MIGRATION_8 = `
CREATE TABLE IF NOT EXISTS accounting_settings (
    tenant_id text PRIMARY KEY REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    base_currency_code varchar(12) NOT NULL CHECK (base_currency_code ~ '^[A-Z]{3,12}$'),
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price numeric(18,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0);
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS currency_code varchar(12) NOT NULL DEFAULT 'XXX';
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS cost_unit_price numeric(18,2) NOT NULL DEFAULT 0 CHECK (cost_unit_price >= 0);
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS returned_quantity integer NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0 AND returned_quantity <= quantity);

CREATE TABLE IF NOT EXISTS suppliers (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    name text NOT NULL,
    phone text,
    email text,
    tax_id text,
    address text,
    external_code text,
    is_active boolean NOT NULL DEFAULT true,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_tenant_external_code_uq ON suppliers (tenant_id, external_code) WHERE external_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_tenant_tax_id_uq ON suppliers (tenant_id, tax_id) WHERE tax_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS purchase_orders (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    supplier_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('draft','confirmed','partially_received','received','cancelled')),
    currency_code varchar(12) NOT NULL,
    total numeric(18,2) NOT NULL CHECK (total >= 0),
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    payload jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,request_key),
    FOREIGN KEY (tenant_id,supplier_id) REFERENCES suppliers(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS purchase_orders_tenant_supplier_created_idx ON purchase_orders (tenant_id,supplier_id,created_at DESC);
CREATE INDEX IF NOT EXISTS purchase_orders_tenant_status_created_idx ON purchase_orders (tenant_id,status,created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    tenant_id text NOT NULL,
    purchase_order_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    product_id text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    received_quantity integer NOT NULL DEFAULT 0 CHECK (received_quantity >= 0 AND received_quantity <= quantity),
    unit_cost numeric(18,2) NOT NULL CHECK (unit_cost >= 0),
    line_total numeric(18,2) NOT NULL CHECK (line_total >= 0),
    PRIMARY KEY (tenant_id,purchase_order_id,line_number),
    FOREIGN KEY (tenant_id,purchase_order_id) REFERENCES purchase_orders(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,product_id) REFERENCES products(tenant_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS goods_receipts (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    purchase_order_id text NOT NULL,
    supplier_id text NOT NULL,
    status text NOT NULL CHECK (status = 'posted'),
    currency_code varchar(12) NOT NULL,
    total numeric(18,2) NOT NULL CHECK (total >= 0),
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    payload jsonb NOT NULL,
    received_by text NOT NULL,
    received_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,request_key),
    FOREIGN KEY (tenant_id,purchase_order_id) REFERENCES purchase_orders(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,supplier_id) REFERENCES suppliers(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS goods_receipts_tenant_po_idx ON goods_receipts (tenant_id,purchase_order_id,received_at DESC);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
    tenant_id text NOT NULL,
    goods_receipt_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    product_id text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    returned_quantity integer NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0 AND returned_quantity <= quantity),
    unit_cost numeric(18,2) NOT NULL CHECK (unit_cost >= 0),
    line_total numeric(18,2) NOT NULL CHECK (line_total >= 0),
    PRIMARY KEY (tenant_id,goods_receipt_id,line_number),
    FOREIGN KEY (tenant_id,goods_receipt_id) REFERENCES goods_receipts(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,product_id) REFERENCES products(tenant_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_accounts (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    account_code text NOT NULL,
    name text NOT NULL,
    account_type text NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','contra_revenue','expense')),
    normal_balance text NOT NULL CHECK (normal_balance IN ('debit','credit')),
    is_active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (tenant_id,account_code)
);

CREATE TABLE IF NOT EXISTS journal_entries (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    source_type text NOT NULL,
    source_id text NOT NULL,
    description text NOT NULL,
    status text NOT NULL CHECK (status = 'posted'),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    posted_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,source_type,source_id)
);
CREATE INDEX IF NOT EXISTS journal_entries_tenant_created_idx ON journal_entries (tenant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS journal_lines (
    tenant_id text NOT NULL,
    journal_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    account_code text NOT NULL,
    debit numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    PRIMARY KEY (tenant_id,journal_id,line_number),
    CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
    FOREIGN KEY (tenant_id,journal_id) REFERENCES journal_entries(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,account_code) REFERENCES accounting_accounts(tenant_id,account_code) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS journal_lines_tenant_account_idx ON journal_lines (tenant_id,account_code,journal_id);

CREATE TABLE IF NOT EXISTS invoices (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    invoice_number text NOT NULL,
    invoice_type text NOT NULL CHECK (invoice_type IN ('sales','purchase')),
    source_type text NOT NULL CHECK (source_type IN ('sales_order','goods_receipt')),
    source_id text NOT NULL,
    customer_id text,
    supplier_id text,
    currency_code varchar(12) NOT NULL,
    total numeric(18,2) NOT NULL CHECK (total >= 0),
    amount_paid numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
    amount_credited numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount_credited >= 0),
    status text NOT NULL CHECK (status IN ('issued','partially_paid','paid','partially_credited','credited')),
    payload jsonb NOT NULL,
    issued_by text NOT NULL,
    issued_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,invoice_number),
    UNIQUE (tenant_id,invoice_type,source_type,source_id),
    CHECK ((invoice_type='sales' AND source_type='sales_order' AND customer_id IS NOT NULL AND supplier_id IS NULL) OR
           (invoice_type='purchase' AND source_type='goods_receipt' AND supplier_id IS NOT NULL AND customer_id IS NULL)),
    FOREIGN KEY (tenant_id,customer_id) REFERENCES customers(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,supplier_id) REFERENCES suppliers(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS invoices_tenant_type_created_idx ON invoices (tenant_id,invoice_type,issued_at DESC);
CREATE INDEX IF NOT EXISTS invoices_tenant_status_idx ON invoices (tenant_id,status,issued_at DESC);
ALTER TABLE goods_receipts ADD COLUMN IF NOT EXISTS invoice_id text;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='goods_receipts_invoice_fk' AND conrelid='goods_receipts'::regclass) THEN
        ALTER TABLE goods_receipts ADD CONSTRAINT goods_receipts_invoice_fk FOREIGN KEY (tenant_id,invoice_id) REFERENCES invoices(tenant_id,id) ON DELETE RESTRICT;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS invoice_items (
    tenant_id text NOT NULL,
    invoice_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    source_line_number integer NOT NULL CHECK (source_line_number > 0),
    product_id text NOT NULL,
    description text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    returned_quantity integer NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0 AND returned_quantity <= quantity),
    unit_price numeric(18,2) NOT NULL CHECK (unit_price >= 0),
    cost_unit_price numeric(18,2) NOT NULL DEFAULT 0 CHECK (cost_unit_price >= 0),
    line_total numeric(18,2) NOT NULL CHECK (line_total >= 0),
    PRIMARY KEY (tenant_id,invoice_id,line_number),
    FOREIGN KEY (tenant_id,invoice_id) REFERENCES invoices(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,product_id) REFERENCES products(tenant_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS return_documents (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    return_type text NOT NULL CHECK (return_type IN ('sales','purchase')),
    source_document_id text NOT NULL,
    invoice_id text,
    total numeric(18,2) NOT NULL CHECK (total >= 0),
    cost_total numeric(18,2) NOT NULL CHECK (cost_total >= 0),
    refund_due numeric(18,2) NOT NULL DEFAULT 0 CHECK (refund_due >= 0),
    refunded_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0 AND refunded_amount <= refund_due),
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    payload jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,request_key),
    FOREIGN KEY (tenant_id,invoice_id) REFERENCES invoices(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS return_documents_tenant_created_idx ON return_documents (tenant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS return_document_items (
    tenant_id text NOT NULL,
    return_id text NOT NULL,
    line_number integer NOT NULL CHECK (line_number > 0),
    product_id text NOT NULL,
    source_line_number integer NOT NULL CHECK (source_line_number > 0),
    quantity integer NOT NULL CHECK (quantity > 0),
    unit_price numeric(18,2) NOT NULL CHECK (unit_price >= 0),
    cost_unit_price numeric(18,2) NOT NULL CHECK (cost_unit_price >= 0),
    line_total numeric(18,2) NOT NULL CHECK (line_total >= 0),
    PRIMARY KEY (tenant_id,return_id,line_number),
    FOREIGN KEY (tenant_id,return_id) REFERENCES return_documents(tenant_id,id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,product_id) REFERENCES products(tenant_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payments (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    invoice_id text,
    return_id text,
    payment_type text NOT NULL CHECK (payment_type IN ('customer_receipt','supplier_payment','customer_refund','supplier_refund')),
    amount numeric(18,2) NOT NULL CHECK (amount > 0),
    method text NOT NULL CHECK (method IN ('cash','bank')),
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    payload jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,request_key),
    FOREIGN KEY (tenant_id,invoice_id) REFERENCES invoices(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,return_id) REFERENCES return_documents(tenant_id,id) ON DELETE RESTRICT,
    CHECK ((invoice_id IS NOT NULL AND return_id IS NULL AND payment_type IN ('customer_receipt','supplier_payment')) OR
           (invoice_id IS NULL AND return_id IS NOT NULL AND payment_type IN ('customer_refund','supplier_refund')))
);
CREATE INDEX IF NOT EXISTS payments_tenant_created_idx ON payments (tenant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS stock_adjustments (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    product_id text NOT NULL,
    quantity_before integer NOT NULL CHECK (quantity_before >= 0),
    quantity_after integer NOT NULL CHECK (quantity_after >= 0),
    delta integer NOT NULL CHECK (delta <> 0),
    reason text NOT NULL,
    request_key text NOT NULL,
    request_hash char(64) NOT NULL,
    journal_id text,
    payload jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id,id),
    UNIQUE (tenant_id,request_key),
    FOREIGN KEY (tenant_id,product_id) REFERENCES products(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,journal_id) REFERENCES journal_entries(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS stock_adjustments_tenant_product_idx ON stock_adjustments (tenant_id,product_id,created_at DESC);
`;


const DATABASE_MIGRATION_9 = `
CREATE TABLE IF NOT EXISTS offline_sync_inbox (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    command_id text NOT NULL,
    actor_id text NOT NULL,
    actor_roles jsonb NOT NULL DEFAULT '[]'::jsonb,
    http_method text NOT NULL CHECK (http_method IN ('POST','PUT','PATCH','DELETE')),
    route text NOT NULL CHECK (route LIKE '/api/%'),
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
    status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','accepted','rejected')),
    captured_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by text,
    reviewed_at timestamptz,
    PRIMARY KEY (tenant_id, command_id),
    UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS offline_sync_inbox_tenant_status_received_idx
    ON offline_sync_inbox (tenant_id, status, received_at DESC);
CREATE INDEX IF NOT EXISTS offline_sync_inbox_tenant_actor_received_idx
    ON offline_sync_inbox (tenant_id, actor_id, received_at DESC);
`;


const DATABASE_MIGRATION_10 = `
CREATE TABLE IF NOT EXISTS hr_employees (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    employee_number text NOT NULL,
    first_name text NOT NULL,
    last_name text NOT NULL,
    work_email text,
    phone text,
    department text,
    job_title text,
    status text NOT NULL CHECK (status IN ('active', 'inactive', 'terminated')),
    hire_date date NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (tenant_id, id),
    CONSTRAINT hr_employees_tenant_employee_number_uq UNIQUE (tenant_id, employee_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_employees_tenant_work_email_uq
    ON hr_employees (tenant_id, lower(work_email))
    WHERE work_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS hr_employees_tenant_status_created_idx
    ON hr_employees (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS hr_employment_contracts (
    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
    id text NOT NULL,
    employee_id text NOT NULL,
    contract_number text NOT NULL,
    country_code char(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}
    private readonly pool: Pool;
    private readonly transactionContext = new AsyncLocalStorage<PoolClient>();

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
        const transactionClient = this.transactionContext.getStore();
        if (transactionClient) return transactionClient.query<Row>(sql, [...values]);
        return this.pool.query<Row>(sql, [...values]);
    }

    async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
        const activeClient = this.transactionContext.getStore();
        if (activeClient) return operation(activeClient);

        const client = await this.pool.connect();
        let transactionOpen = false;
        try {
            await client.query("BEGIN");
            transactionOpen = true;
            const result = await this.transactionContext.run(client, () => operation(client));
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
            const baseApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [1]);
            if (!baseApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_1);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [1]);
            }
            const approvalAuditApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [2]);
            if (!approvalAuditApplied.rowCount) {
                await client.query("ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS approved_by text, ADD COLUMN IF NOT EXISTS approved_at timestamptz");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [2]);
            }
            const conversationIndexApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [3]);
            if (!conversationIndexApplied.rowCount) {
                await client.query("CREATE INDEX IF NOT EXISTS memory_documents_conversation_user_idx ON memory_documents (tenant_id, (payload->>'userId'), created_at DESC) WHERE kind = 'brain-conversation'");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [3]);
            }
            const auditEventsApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [4]);
            if (!auditEventsApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS audit_events (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    actor_id text NOT NULL,
                    action text NOT NULL,
                    resource_type text NOT NULL,
                    resource_id text NOT NULL,
                    outcome text NOT NULL CHECK (outcome IN ('STARTED', 'SUCCEEDED', 'FAILED')),
                    details jsonb NOT NULL DEFAULT '{}'::jsonb,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id)
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_created_idx ON audit_events (tenant_id, created_at DESC, id DESC)");
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_actor_created_idx ON audit_events (tenant_id, actor_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [4]);
            }
            const inventoryLedgerApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [5]);
            if (!inventoryLedgerApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS stock_movements (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    product_id text NOT NULL,
                    actor_id text NOT NULL,
                    movement_type text NOT NULL CHECK (movement_type IN ('receive', 'issue')),
                    quantity integer NOT NULL CHECK (quantity > 0),
                    delta integer NOT NULL,
                    reason text NOT NULL,
                    request_key text NOT NULL,
                    stock_after integer NOT NULL CHECK (stock_after >= 0),
                    payload jsonb NOT NULL,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id),
                    UNIQUE (tenant_id, request_key),
                    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS stock_movements_tenant_product_created_idx ON stock_movements (tenant_id, product_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [5]);
            }
            const intelligenceLearningApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [6]);
            if (!intelligenceLearningApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_6);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [6]);
            }
            const salesOrdersApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [7]);
            if (!salesOrdersApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_7);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [7]);
            }
            const tradeCycleApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [8]);
            if (!tradeCycleApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_8);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [8]);
            }
            const offlineInboxApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [9]);
            if (!offlineInboxApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_9);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [9]);
            }
            const hrCoreApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [10]);
            if (!hrCoreApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_10);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [10]);
            }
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
),
    work_location_code text NOT NULL,
    legal_employer text NOT NULL,
    employment_type text NOT NULL CHECK (employment_type IN ('permanent', 'fixed_term', 'part_time', 'hourly', 'contractor')),
    start_date date NOT NULL,
    end_date date,
    base_salary_minor numeric(16, 0) NOT NULL CHECK (base_salary_minor >= 0),
    currency_code char(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}
    private readonly pool: Pool;
    private readonly transactionContext = new AsyncLocalStorage<PoolClient>();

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
        const transactionClient = this.transactionContext.getStore();
        if (transactionClient) return transactionClient.query<Row>(sql, [...values]);
        return this.pool.query<Row>(sql, [...values]);
    }

    async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
        const activeClient = this.transactionContext.getStore();
        if (activeClient) return operation(activeClient);

        const client = await this.pool.connect();
        let transactionOpen = false;
        try {
            await client.query("BEGIN");
            transactionOpen = true;
            const result = await this.transactionContext.run(client, () => operation(client));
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
            const baseApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [1]);
            if (!baseApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_1);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [1]);
            }
            const approvalAuditApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [2]);
            if (!approvalAuditApplied.rowCount) {
                await client.query("ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS approved_by text, ADD COLUMN IF NOT EXISTS approved_at timestamptz");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [2]);
            }
            const conversationIndexApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [3]);
            if (!conversationIndexApplied.rowCount) {
                await client.query("CREATE INDEX IF NOT EXISTS memory_documents_conversation_user_idx ON memory_documents (tenant_id, (payload->>'userId'), created_at DESC) WHERE kind = 'brain-conversation'");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [3]);
            }
            const auditEventsApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [4]);
            if (!auditEventsApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS audit_events (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    actor_id text NOT NULL,
                    action text NOT NULL,
                    resource_type text NOT NULL,
                    resource_id text NOT NULL,
                    outcome text NOT NULL CHECK (outcome IN ('STARTED', 'SUCCEEDED', 'FAILED')),
                    details jsonb NOT NULL DEFAULT '{}'::jsonb,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id)
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_created_idx ON audit_events (tenant_id, created_at DESC, id DESC)");
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_actor_created_idx ON audit_events (tenant_id, actor_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [4]);
            }
            const inventoryLedgerApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [5]);
            if (!inventoryLedgerApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS stock_movements (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    product_id text NOT NULL,
                    actor_id text NOT NULL,
                    movement_type text NOT NULL CHECK (movement_type IN ('receive', 'issue')),
                    quantity integer NOT NULL CHECK (quantity > 0),
                    delta integer NOT NULL,
                    reason text NOT NULL,
                    request_key text NOT NULL,
                    stock_after integer NOT NULL CHECK (stock_after >= 0),
                    payload jsonb NOT NULL,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id),
                    UNIQUE (tenant_id, request_key),
                    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS stock_movements_tenant_product_created_idx ON stock_movements (tenant_id, product_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [5]);
            }
            const intelligenceLearningApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [6]);
            if (!intelligenceLearningApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_6);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [6]);
            }
            const salesOrdersApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [7]);
            if (!salesOrdersApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_7);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [7]);
            }
            const tradeCycleApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [8]);
            if (!tradeCycleApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_8);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [8]);
            }
            const offlineInboxApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [9]);
            if (!offlineInboxApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_9);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [9]);
            }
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
),
    currency_exponent smallint NOT NULL CHECK (currency_exponent BETWEEN 0 AND 4),
    pay_frequency text NOT NULL CHECK (pay_frequency IN ('monthly', 'weekly', 'biweekly', 'hourly')),
    status text NOT NULL CHECK (status IN ('draft', 'active', 'ended', 'cancelled')),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (tenant_id, id),
    CONSTRAINT hr_employment_contracts_tenant_contract_number_uq UNIQUE (tenant_id, contract_number),
    CONSTRAINT hr_employment_contracts_employee_fk
        FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE RESTRICT,
    CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS hr_contracts_tenant_employee_dates_idx
    ON hr_employment_contracts (tenant_id, employee_id, start_date DESC, end_date);
CREATE INDEX IF NOT EXISTS hr_contracts_tenant_status_start_idx
    ON hr_employment_contracts (tenant_id, status, start_date DESC);
`;

export class PostgresDatabase {
    private readonly pool: Pool;
    private readonly transactionContext = new AsyncLocalStorage<PoolClient>();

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
        const transactionClient = this.transactionContext.getStore();
        if (transactionClient) return transactionClient.query<Row>(sql, [...values]);
        return this.pool.query<Row>(sql, [...values]);
    }

    async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
        const activeClient = this.transactionContext.getStore();
        if (activeClient) return operation(activeClient);

        const client = await this.pool.connect();
        let transactionOpen = false;
        try {
            await client.query("BEGIN");
            transactionOpen = true;
            const result = await this.transactionContext.run(client, () => operation(client));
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
            const baseApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [1]);
            if (!baseApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_1);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [1]);
            }
            const approvalAuditApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [2]);
            if (!approvalAuditApplied.rowCount) {
                await client.query("ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS approved_by text, ADD COLUMN IF NOT EXISTS approved_at timestamptz");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [2]);
            }
            const conversationIndexApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [3]);
            if (!conversationIndexApplied.rowCount) {
                await client.query("CREATE INDEX IF NOT EXISTS memory_documents_conversation_user_idx ON memory_documents (tenant_id, (payload->>'userId'), created_at DESC) WHERE kind = 'brain-conversation'");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [3]);
            }
            const auditEventsApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [4]);
            if (!auditEventsApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS audit_events (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    actor_id text NOT NULL,
                    action text NOT NULL,
                    resource_type text NOT NULL,
                    resource_id text NOT NULL,
                    outcome text NOT NULL CHECK (outcome IN ('STARTED', 'SUCCEEDED', 'FAILED')),
                    details jsonb NOT NULL DEFAULT '{}'::jsonb,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id)
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_created_idx ON audit_events (tenant_id, created_at DESC, id DESC)");
                await client.query("CREATE INDEX IF NOT EXISTS audit_events_tenant_actor_created_idx ON audit_events (tenant_id, actor_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [4]);
            }
            const inventoryLedgerApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [5]);
            if (!inventoryLedgerApplied.rowCount) {
                await client.query(`CREATE TABLE IF NOT EXISTS stock_movements (
                    tenant_id text NOT NULL REFERENCES tenant_registry(tenant_id) ON DELETE CASCADE,
                    id text NOT NULL,
                    product_id text NOT NULL,
                    actor_id text NOT NULL,
                    movement_type text NOT NULL CHECK (movement_type IN ('receive', 'issue')),
                    quantity integer NOT NULL CHECK (quantity > 0),
                    delta integer NOT NULL,
                    reason text NOT NULL,
                    request_key text NOT NULL,
                    stock_after integer NOT NULL CHECK (stock_after >= 0),
                    payload jsonb NOT NULL,
                    created_at timestamptz NOT NULL,
                    PRIMARY KEY (tenant_id, id),
                    UNIQUE (tenant_id, request_key),
                    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT
                )`);
                await client.query("CREATE INDEX IF NOT EXISTS stock_movements_tenant_product_created_idx ON stock_movements (tenant_id, product_id, created_at DESC)");
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [5]);
            }
            const intelligenceLearningApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [6]);
            if (!intelligenceLearningApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_6);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [6]);
            }
            const salesOrdersApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [7]);
            if (!salesOrdersApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_7);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [7]);
            }
            const tradeCycleApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [8]);
            if (!tradeCycleApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_8);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [8]);
            }
            const offlineInboxApplied = await client.query<{ version: number }>("SELECT version FROM schema_migrations WHERE version = $1", [9]);
            if (!offlineInboxApplied.rowCount) {
                await client.query(DATABASE_MIGRATION_9);
                await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [9]);
            }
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

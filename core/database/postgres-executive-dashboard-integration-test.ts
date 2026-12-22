import "dotenv/config";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PostgresDatabase } from "./postgres-database";
import { closeSharedDatabase } from "./shared-database";

const JWT_SECRET = "ghalam-executive-dashboard-integration-secret-2026";
function encode(value: unknown): string { return Buffer.from(JSON.stringify(value)).toString("base64url"); }
function token(tenantId: string, subject: string, roles: string[]): string {
    const content = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
        sub: subject, tenantId, iss: "ghalam-ai", aud: "ghalam-ai-api", roles,
        exp: Math.floor(Date.now() / 1000) + 180
    })}`;
    return `${content}.${createHmac("sha256", JWT_SECRET).update(content).digest("base64url")}`;
}

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED_FOR_EXECUTIVE_DASHBOARD_TEST");
    const database = PostgresDatabase.fromEnvironment();
    const tenantId = `dashboard-a-${randomUUID()}`;
    const otherTenant = `dashboard-b-${randomUUID()}`;
    const customerId = randomUUID();
    const supplierId = randomUUID();
    const salesOrderId = randomUUID();
    const purchaseOrderId = randomUUID();
    const salesInvoiceId = randomUUID();
    const purchaseInvoiceId = randomUUID();
    const productId = randomUUID();
    const employeeId = randomUUID();
    const now = new Date();
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;
    let server: Server | undefined;

    const request = async (baseUrl: string, tenant: string, roles: string[], path: string) => {
        const response = await fetch(baseUrl + path, {
            headers: { authorization: `Bearer ${token(tenant, "dashboard-test-user", roles)}` }
        });
        return { response, payload: await response.json() as Record<string, any> };
    };

    try {
        await database.migrate();
        await database.transaction(async client => {
            await database.ensureTenant(client, tenantId);
            await database.ensureTenant(client, otherTenant);
            await client.query(
                "INSERT INTO accounting_settings (tenant_id,base_currency_code,updated_by) VALUES ($1,'TOMAN','dashboard-test')",
                [tenantId]
            );
            await client.query(
                "INSERT INTO customers (tenant_id,id,payload,created_at) VALUES ($1,$2,$3::jsonb,$4)",
                [tenantId, customerId, JSON.stringify({ name: "Dashboard customer" }), now]
            );
            await client.query(
                "INSERT INTO suppliers (tenant_id,id,name,payload) VALUES ($1,$2,'Dashboard supplier',$3::jsonb)",
                [tenantId, supplierId, JSON.stringify({ name: "Dashboard supplier" })]
            );
            await client.query(
                "INSERT INTO products (tenant_id,id,name,category,price,stock,is_sample,payload,created_at) VALUES ($1,$2,'Dashboard product','office',100,7,false,$3::jsonb,$4)",
                [tenantId, productId, JSON.stringify({}), now]
            );
            await client.query(
                `INSERT INTO sales_orders (tenant_id,id,customer_id,actor_id,status,request_key,request_hash,total,created_at,payload)
                 VALUES ($1,$2,$3,'dashboard-test','confirmed',$4,$5,100,$6,'{}'::jsonb)`,
                [tenantId, salesOrderId, customerId, randomUUID(), "a".repeat(64), now]
            );
            await client.query(
                `INSERT INTO purchase_orders (tenant_id,id,supplier_id,status,currency_code,total,request_key,request_hash,payload,created_by,created_at,updated_at)
                 VALUES ($1,$2,$3,'confirmed','TOMAN',70,$4,$5,'{}'::jsonb,'dashboard-test',$6,$6)`,
                [tenantId, purchaseOrderId, supplierId, randomUUID(), "b".repeat(64), now]
            );
            await client.query(
                `INSERT INTO invoices (tenant_id,id,invoice_number,invoice_type,source_type,source_id,customer_id,currency_code,total,amount_paid,amount_credited,status,payload,issued_by,issued_at)
                 VALUES ($1,$2,$3,'sales','sales_order',$4,$5,'TOMAN',100,40,10,'partially_credited','{}'::jsonb,'dashboard-test',$6)`,
                [tenantId, salesInvoiceId, "DASH-S-" + randomUUID(), salesOrderId, customerId, now]
            );
            await client.query(
                `INSERT INTO invoices (tenant_id,id,invoice_number,invoice_type,source_type,source_id,supplier_id,currency_code,total,amount_paid,amount_credited,status,payload,issued_by,issued_at)
                 VALUES ($1,$2,$3,'purchase','goods_receipt',$4,$5,'TOMAN',70,20,5,'partially_credited','{}'::jsonb,'dashboard-test',$6)`,
                [tenantId, purchaseInvoiceId, "DASH-P-" + randomUUID(), randomUUID(), supplierId, now]
            );
            await client.query(
                `INSERT INTO payments (tenant_id,id,invoice_id,return_id,payment_type,amount,method,request_key,request_hash,payload,created_by,created_at)
                 VALUES ($1,$2,$3,NULL,'customer_receipt',40,'cash',$4,$5,'{}'::jsonb,'dashboard-test',$6)`,
                [tenantId, randomUUID(), salesInvoiceId, randomUUID(), "c".repeat(64), now]
            );
            await client.query(
                `INSERT INTO payments (tenant_id,id,invoice_id,return_id,payment_type,amount,method,request_key,request_hash,payload,created_by,created_at)
                 VALUES ($1,$2,$3,NULL,'supplier_payment',20,'bank',$4,$5,'{}'::jsonb,'dashboard-test',$6)`,
                [tenantId, randomUUID(), purchaseInvoiceId, randomUUID(), "d".repeat(64), now]
            );
            await client.query(
                `INSERT INTO hr_employees (tenant_id,id,employee_number,first_name,last_name,status,hire_date,created_by,created_at,updated_at,payload)
                 VALUES ($1,$2,'DASH-001','Dashboard','Employee','active','2026-01-01','dashboard-test',$3,$3,'{}'::jsonb)`,
                [tenantId, employeeId, now]
            );
        });

        const { default: app } = await import("../../apps/api/src/app");
        server = app.listen(0);
        await new Promise<void>((resolve, reject) => {
            server!.once("listening", resolve);
            server!.once("error", reject);
        });
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("DASHBOARD_TEST_SERVER_BIND_FAILED");
        const baseUrl = `http://127.0.0.1:${address.port}`;

        const dashboard = await request(baseUrl, tenantId, ["accounting"], "/api/dashboard/executive");
        assert.equal(dashboard.response.status, 200);
        assert.equal(dashboard.payload.success, true);
        assert.equal(dashboard.payload.dashboard.currencyCode, "TOMAN");
        assert.equal(dashboard.payload.dashboard.counts.salesOrders, 1);
        assert.equal(dashboard.payload.dashboard.counts.purchaseOrders, 1);
        assert.equal(dashboard.payload.dashboard.counts.invoices, 2);
        assert.equal(dashboard.payload.dashboard.counts.payments, 2);
        assert.equal(dashboard.payload.dashboard.counts.activeEmployees, 1);
        assert.equal(dashboard.payload.dashboard.counts.activeProducts, 1);
        assert.equal(dashboard.payload.dashboard.counts.inventoryUnits, "7");
        const finance = dashboard.payload.dashboard.financialByCurrency.find((item: any) => item.currency_code === "TOMAN");
        assert.ok(finance);
        assert.equal(finance.sales_invoiced, "100.00");
        assert.equal(finance.sales_outstanding, "50.00");
        assert.equal(finance.purchase_invoiced, "70.00");
        assert.equal(finance.purchase_outstanding, "45.00");
        assert.equal(dashboard.payload.dashboard.accountingIntegrity.balanced, true);

        const isolated = await request(baseUrl, otherTenant, ["accounting"], "/api/dashboard/executive");
        assert.equal(isolated.response.status, 200);
        assert.equal(isolated.payload.dashboard.counts.salesOrders, 0);
        assert.equal(isolated.payload.dashboard.counts.invoices, 0);
        assert.equal(isolated.payload.dashboard.counts.activeEmployees, 0);
        assert.deepEqual(isolated.payload.dashboard.financialByCurrency, []);

        const forbidden = await request(baseUrl, tenantId, ["support"], "/api/dashboard/executive");
        assert.equal(forbidden.response.status, 403);
        const salesForbidden = await request(baseUrl, tenantId, ["sales"], "/api/dashboard/executive");
        assert.equal(salesForbidden.response.status, 403);
        const invalidRange = await request(baseUrl, tenantId, ["accounting"], "/api/dashboard/executive?from=2026-12-31&to=2026-01-01");
        assert.equal(invalidRange.response.status, 400);
        const excessiveRange = await request(baseUrl, tenantId, ["accounting"], "/api/dashboard/executive?from=2024-01-01&to=2026-01-01");
        assert.equal(excessiveRange.response.status, 400);

        console.log("POSTGRES EXECUTIVE DASHBOARD FINANCIAL AND OPERATIONAL AGGREGATES: PASS");
        console.log("POSTGRES EXECUTIVE DASHBOARD TENANT ISOLATION AND RBAC: PASS");
        console.log("POSTGRES EXECUTIVE DASHBOARD DATE RANGE VALIDATION: PASS");
        console.log("POSTGRES EXECUTIVE DASHBOARD INTEGRATION TEST: PASS");
    } finally {
        if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        await closeSharedDatabase().catch(() => undefined);
        try {
            await database.transaction(async client => {
                await client.query("DELETE FROM tenant_registry WHERE tenant_id = ANY($1::text[])", [[tenantId, otherTenant]]);
            });
        } finally {
            await database.close();
        }
    }
}

void run().catch(error => {
    console.error("POSTGRES EXECUTIVE DASHBOARD INTEGRATION TEST: FAIL", error instanceof Error ? error.message : "UNKNOWN_ERROR");
    process.exitCode = 1;
});

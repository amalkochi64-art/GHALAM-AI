import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PostgresDatabase } from "./postgres-database";
import { closeSharedDatabase } from "./shared-database";
import { PostgresProductRepository } from "./postgres-product-repository";
import { PostgresCustomerRepository } from "./postgres-customer-repository";

const JWT_SECRET = "ghalam-trade-cycle-integration-secret-2026";
function b64(value: unknown): string { return Buffer.from(JSON.stringify(value)).toString("base64url"); }
function token(tenantId: string, subject: string, roles: string[]): string {
    const content = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: subject, tenantId, iss: "ghalam-ai", aud: "ghalam-ai-api", roles, exp: Math.floor(Date.now() / 1000) + 180 })}`;
    return `${content}.${createHmac("sha256", JWT_SECRET).update(content).digest("base64url")}`;
}

async function run(): Promise<void> {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL_REQUIRED_FOR_TRADE_CYCLE_TEST");
    const database = PostgresDatabase.fromEnvironment();
    const tenantId = `trade-cycle-${randomUUID()}`;
    const otherTenant = `trade-cycle-other-${randomUUID()}`;
    const productId = `trade-product-${randomUUID()}`;
    const customerId = `trade-customer-${randomUUID()}`;
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;
    let server: Server | undefined;
    let didMigrate = false;

    const request = async (baseUrl: string, path: string, role: string[], method = "GET", body?: unknown, idempotencyKey?: string): Promise<{ response: Response; payload: Record<string, any> }> => {
        const headers: Record<string, string> = { authorization: `Bearer ${token(tenantId, `test-${role[0]}`, role)}` };
        if (body !== undefined) headers["content-type"] = "application/json";
        if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
        const response = await fetch(`${baseUrl}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
        const payload = await response.json() as Record<string, any>;
        return { response, payload };
    };

    try {
        await database.migrate();
        didMigrate = true;
        const versions = await database.query<{ version: number }>("SELECT version FROM schema_migrations ORDER BY version");
        if (!versions.rows.some(row => Number(row.version) === 8)) throw new Error("TRADE_CYCLE_MIGRATION_8_MISSING");

        const products = new PostgresProductRepository(database);
        await products.add({ id: productId, name: "Trade cycle test desk", category: "office-desk", price: 100, stock: 0, features: [] }, tenantId, "test-inventory");
        const customers = new PostgresCustomerRepository(database);
        await customers.create({ tenantId, id: customerId, name: "Trade cycle test customer", score: 0, createdAt: new Date() });

        const { default: app } = await import("../../apps/api/src/app");
        server = app.listen(0);
        await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("TRADE_CYCLE_TEST_SERVER_BIND_FAILED");
        const baseUrl = `http://127.0.0.1:${address.port}`;

        const currencyResult = await request(baseUrl, "/api/accounting/settings/currency", ["accounting"], "PUT", { baseCurrencyCode: "TOMAN" });
        if (currencyResult.response.status !== 200 || currencyResult.payload.settings?.baseCurrencyCode !== "TOMAN") throw new Error("ACCOUNTING_BASE_CURRENCY_CONFIG_FAILED");

        const supplierResult = await request(baseUrl, "/api/suppliers", ["purchasing"], "POST", { name: "Integration Supplier", externalCode: `SUP-${randomUUID()}`, phone: "0000000000" });
        if (supplierResult.response.status !== 201 || !supplierResult.payload.supplier?.id) throw new Error("SUPPLIER_API_CREATE_FAILED");
        const supplierId = String(supplierResult.payload.supplier.id);

        const mixedCurrencyOrder = await request(baseUrl, "/api/purchases/orders", ["purchasing"], "POST", {
            supplierId, currencyCode: "IRR", notes: "Must not mix currencies", items: [{ productId, quantity: 1, unitCost: 25 }]
        }, `mixed-currency-${randomUUID()}`);
        if (mixedCurrencyOrder.response.status !== 409 || mixedCurrencyOrder.payload.error !== "TENANT_CURRENCY_MISMATCH") throw new Error("MIXED_CURRENCY_PURCHASE_NOT_REJECTED");

        const poKey = `po-${randomUUID()}`;
        const poResult = await request(baseUrl, "/api/purchases/orders", ["purchasing"], "POST", {
            supplierId, currencyCode: "TOMAN", notes: "Integration test PO", items: [{ productId, quantity: 10, unitCost: 25 }]
        }, poKey);
        if (poResult.response.status !== 201 || poResult.payload.purchaseOrder?.status !== "draft") throw new Error("PURCHASE_ORDER_API_CREATE_FAILED");
        const poId = String(poResult.payload.purchaseOrder.id);
        const confirmResult = await request(baseUrl, `/api/purchases/orders/${poId}/confirm`, ["purchasing"], "POST");
        if (confirmResult.response.status !== 200 || confirmResult.payload.purchaseOrder?.status !== "confirmed") throw new Error("PURCHASE_ORDER_CONFIRM_FAILED");

        const receiptKey = `receipt-${randomUUID()}`;
        const receiptResult = await request(baseUrl, `/api/purchases/orders/${poId}/receipts`, ["inventory"], "POST", { items: [{ purchaseOrderLine: 1, quantity: 10 }] }, receiptKey);
        if (receiptResult.response.status !== 201 || receiptResult.payload.receipt?.total !== 250) throw new Error("GOODS_RECEIPT_API_FAILED");
        const receiptId = String(receiptResult.payload.receipt.id);
        const receiptReplay = await request(baseUrl, `/api/purchases/orders/${poId}/receipts`, ["inventory"], "POST", { items: [{ purchaseOrderLine: 1, quantity: 10 }] }, receiptKey);
        if (receiptReplay.response.status !== 200 || receiptReplay.payload.receipt?.id !== receiptId) throw new Error("GOODS_RECEIPT_IDEMPOTENCY_FAILED");
        const purchaseOrdersRead = await request(baseUrl, "/api/purchases/orders", ["purchasing"]);
        const receiptsRead = await request(baseUrl, "/api/purchases/receipts", ["inventory"]);
        if (purchaseOrdersRead.response.status !== 200 || !purchaseOrdersRead.payload.purchaseOrders?.some((item: any) => item.id === poId)) throw new Error("PURCHASE_ORDER_READ_API_FAILED");
        if (receiptsRead.response.status !== 200 || !receiptsRead.payload.receipts?.some((item: any) => item.id === receiptId)) throw new Error("GOODS_RECEIPT_READ_API_FAILED");

        const purchaseInvoiceResult = await request(baseUrl, `/api/purchases/receipts/${receiptId}/invoice`, ["accounting"], "POST", { invoiceNumber: `PINV-${randomUUID().slice(0, 8)}` });
        if (purchaseInvoiceResult.response.status !== 201 || purchaseInvoiceResult.payload.invoice?.total !== 250) throw new Error("PURCHASE_INVOICE_API_FAILED");
        const purchaseInvoiceId = String(purchaseInvoiceResult.payload.invoice.id);
        const supplierPaymentKey = `supplier-pay-${randomUUID()}`;
        const supplierPayment = await request(baseUrl, `/api/invoices/${purchaseInvoiceId}/payments`, ["accounting"], "POST", { amount: 250, method: "bank" }, supplierPaymentKey);
        if (supplierPayment.response.status !== 201) throw new Error("SUPPLIER_PAYMENT_API_FAILED");
        const supplierPaymentReplay = await request(baseUrl, `/api/invoices/${purchaseInvoiceId}/payments`, ["accounting"], "POST", { amount: 250, method: "bank" }, supplierPaymentKey);
        if (supplierPaymentReplay.response.status !== 200 || supplierPaymentReplay.payload.payment?.id !== supplierPayment.payload.payment?.id) throw new Error("SUPPLIER_PAYMENT_IDEMPOTENCY_FAILED");

        const purchaseReturnKey = `purchase-return-${randomUUID()}`;
        const purchaseReturn = await request(baseUrl, `/api/purchases/receipts/${receiptId}/returns`, ["inventory"], "POST", {
            items: [{ sourceLine: 1, quantity: 1 }], reason: "Damaged on arrival"
        }, purchaseReturnKey);
        if (purchaseReturn.response.status !== 201 || purchaseReturn.payload.returnDocument?.refundDue !== 25) throw new Error("PURCHASE_RETURN_API_FAILED");
        const purchaseReturnId = String(purchaseReturn.payload.returnDocument.id);
        const purchaseReturnReplay = await request(baseUrl, `/api/purchases/receipts/${receiptId}/returns`, ["inventory"], "POST", {
            items: [{ sourceLine: 1, quantity: 1 }], reason: "Damaged on arrival"
        }, purchaseReturnKey);
        if (purchaseReturnReplay.response.status !== 200 || purchaseReturnReplay.payload.returnDocument?.id !== purchaseReturnId) throw new Error("PURCHASE_RETURN_IDEMPOTENCY_FAILED");
        const purchaseInvoicesAfterReturn = await request(baseUrl, "/api/invoices", ["accounting"]);
        if (purchaseInvoicesAfterReturn.response.status !== 200 || !purchaseInvoicesAfterReturn.payload.invoices?.some((item: any) => item.id === purchaseInvoiceId && item.status === "partially_credited")) throw new Error("PURCHASE_INVOICE_CREDIT_STATUS_FAILED");
        const supplierRefundKey = `supplier-refund-${randomUUID()}`;
        const supplierRefund = await request(baseUrl, `/api/returns/${purchaseReturnId}/settlements`, ["accounting"], "POST", { amount: 25, method: "bank" }, supplierRefundKey);
        if (supplierRefund.response.status !== 201) throw new Error("SUPPLIER_REFUND_SETTLEMENT_FAILED");
        const supplierRefundReplay = await request(baseUrl, `/api/returns/${purchaseReturnId}/settlements`, ["accounting"], "POST", { amount: 25, method: "bank" }, supplierRefundKey);
        if (supplierRefundReplay.response.status !== 200 || supplierRefundReplay.payload.payment?.id !== supplierRefund.payload.payment?.id) throw new Error("SUPPLIER_REFUND_IDEMPOTENCY_FAILED");

        const leadResult = await request(baseUrl, "/api/sales/leads", ["sales"], "POST", { customerId, value: 200 });
        if (leadResult.response.status !== 201 || !leadResult.payload.lead?.id) throw new Error("SALES_LEAD_CREATE_FAILED");
        const leadId = String(leadResult.payload.lead.id);
        const qualify = await request(baseUrl, `/api/sales/leads/${leadId}/stage`, ["sales"], "PATCH", { stage: "qualified" });
        if (qualify.response.status !== 200) throw new Error("SALES_LEAD_QUALIFY_FAILED");
        const propose = await request(baseUrl, `/api/sales/leads/${leadId}/stage`, ["sales"], "PATCH", { stage: "proposal" });
        if (propose.response.status !== 200) throw new Error("SALES_LEAD_PROPOSAL_FAILED");
        const overstockOrder = await request(baseUrl, "/api/sales/orders", ["sales"], "POST", {
            customerId, leadId, currencyCode: "TOMAN", items: [{ productId, quantity: 100 }]
        }, `overstock-order-${randomUUID()}`);
        if (overstockOrder.response.status !== 409) throw new Error("OVERSTOCK_ORDER_NOT_REJECTED");
        const afterRejectedOrder = await products.findById(productId, tenantId);
        if (!afterRejectedOrder || afterRejectedOrder.stock !== 9) throw new Error("OVERSTOCK_ORDER_DID_NOT_ROLLBACK_STOCK");

        const salesOrderKey = `sale-order-${randomUUID()}`;
        const orderBody = { customerId, leadId, currencyCode: "TOMAN", items: [{ productId, quantity: 2 }] };
        const orderResult = await request(baseUrl, "/api/sales/orders", ["sales"], "POST", orderBody, salesOrderKey);
        if (orderResult.response.status !== 201 || orderResult.payload.order?.total !== 200) throw new Error("SALES_ORDER_API_FAILED");
        const orderId = String(orderResult.payload.order.id);
        const orderReplay = await request(baseUrl, "/api/sales/orders", ["sales"], "POST", orderBody, salesOrderKey);
        if (orderReplay.response.status !== 200 || orderReplay.payload.order?.id !== orderId) throw new Error("SALES_ORDER_IDEMPOTENCY_FAILED");
        const salesInvoiceResult = await request(baseUrl, `/api/sales/orders/${orderId}/invoice`, ["accounting"], "POST", { invoiceNumber: `SINV-${randomUUID().slice(0, 8)}` });
        if (salesInvoiceResult.response.status !== 201 || salesInvoiceResult.payload.invoice?.total !== 200 || salesInvoiceResult.payload.invoice?.currencyCode !== "TOMAN") throw new Error("SALES_INVOICE_API_FAILED");
        const salesInvoiceId = String(salesInvoiceResult.payload.invoice.id);
        const customerPaymentKey = `customer-pay-${randomUUID()}`;
        const customerPayment = await request(baseUrl, `/api/invoices/${salesInvoiceId}/payments`, ["accounting"], "POST", { amount: 200, method: "cash" }, customerPaymentKey);
        if (customerPayment.response.status !== 201) throw new Error("CUSTOMER_PAYMENT_API_FAILED");
        const customerPaymentReplay = await request(baseUrl, `/api/invoices/${salesInvoiceId}/payments`, ["accounting"], "POST", { amount: 200, method: "cash" }, customerPaymentKey);
        if (customerPaymentReplay.response.status !== 200 || customerPaymentReplay.payload.payment?.id !== customerPayment.payload.payment?.id) throw new Error("CUSTOMER_PAYMENT_IDEMPOTENCY_FAILED");

        const salesReturnKey = `sales-return-${randomUUID()}`;
        const salesReturn = await request(baseUrl, `/api/sales/invoices/${salesInvoiceId}/returns`, ["inventory"], "POST", {
            items: [{ sourceLine: 1, quantity: 1 }], reason: "Customer return"
        }, salesReturnKey);
        if (salesReturn.response.status !== 201 || salesReturn.payload.returnDocument?.refundDue !== 100) throw new Error("SALES_RETURN_API_FAILED");
        const salesInvoicesAfterReturn = await request(baseUrl, "/api/invoices", ["accounting"]);
        if (salesInvoicesAfterReturn.response.status !== 200 || !salesInvoicesAfterReturn.payload.invoices?.some((item: any) => item.id === salesInvoiceId && item.status === "partially_credited")) throw new Error("SALES_INVOICE_CREDIT_STATUS_FAILED");
        const salesReturnId = String(salesReturn.payload.returnDocument.id);
        const salesReturnReplay = await request(baseUrl, `/api/sales/invoices/${salesInvoiceId}/returns`, ["inventory"], "POST", {
            items: [{ sourceLine: 1, quantity: 1 }], reason: "Customer return"
        }, salesReturnKey);
        if (salesReturnReplay.response.status !== 200 || salesReturnReplay.payload.returnDocument?.id !== salesReturnId) throw new Error("SALES_RETURN_IDEMPOTENCY_FAILED");
        const returnRead = await request(baseUrl, "/api/returns?type=sales", ["sales"]);
        if (returnRead.response.status !== 200 || !returnRead.payload.returns?.some((item: any) => item.id === salesReturnId)) throw new Error("RETURN_READ_API_FAILED");
        const customerRefundKey = `customer-refund-${randomUUID()}`;
        const customerRefund = await request(baseUrl, `/api/returns/${salesReturnId}/settlements`, ["accounting"], "POST", { amount: 100, method: "cash" }, customerRefundKey);
        if (customerRefund.response.status !== 201) throw new Error("CUSTOMER_REFUND_SETTLEMENT_FAILED");
        const customerRefundReplay = await request(baseUrl, `/api/returns/${salesReturnId}/settlements`, ["accounting"], "POST", { amount: 100, method: "cash" }, customerRefundKey);
        if (customerRefundReplay.response.status !== 200 || customerRefundReplay.payload.payment?.id !== customerRefund.payload.payment?.id) throw new Error("CUSTOMER_REFUND_IDEMPOTENCY_FAILED");

        const adjustmentKey = `stock-adjustment-${randomUUID()}`;
        const adjustmentBody = { productId, countedQuantity: 7, reason: "Physical count variance" };
        const adjustment = await request(baseUrl, "/api/inventory/adjustments", ["inventory"], "POST", adjustmentBody, adjustmentKey);
        if (adjustment.response.status !== 201 || adjustment.payload.adjustment?.quantityAfter !== 7) throw new Error("STOCK_ADJUSTMENT_API_FAILED");
        const adjustmentReplay = await request(baseUrl, "/api/inventory/adjustments", ["inventory"], "POST", adjustmentBody, adjustmentKey);
        if (adjustmentReplay.response.status !== 200 || adjustmentReplay.payload.adjustment?.id !== adjustment.payload.adjustment?.id) throw new Error("STOCK_ADJUSTMENT_IDEMPOTENCY_FAILED");
        const productAfter = await products.findById(productId, tenantId);
        if (!productAfter || productAfter.stock !== 7) throw new Error("FINAL_STOCK_BALANCE_INCORRECT");

        const journalBalance = await database.query<{ unbalanced: number }>(
            `SELECT count(*)::int AS unbalanced FROM (
                SELECT j.id FROM journal_entries j JOIN journal_lines l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
                WHERE j.tenant_id=$1 GROUP BY j.id HAVING sum(l.debit) <> sum(l.credit)
             ) q`, [tenantId]
        );
        if (journalBalance.rows[0]?.unbalanced !== 0) throw new Error("UNBALANCED_ACCOUNTING_JOURNAL_FOUND");
        const journalRead = await request(baseUrl, "/api/accounting/journal?limit=100", ["accounting"]);
        if (journalRead.response.status !== 200 || !Array.isArray(journalRead.payload.entries) || journalRead.payload.entries.length < 8) {
            const entryCount = Array.isArray(journalRead.payload.entries) ? journalRead.payload.entries.length : "not-array";
            const responseError = typeof journalRead.payload.error === "string" ? journalRead.payload.error : "none";
            throw new Error(`ACCOUNTING_JOURNAL_API_READ_FAILED status=${journalRead.response.status} error=${responseError} entries=${entryCount}`);
        }
        const trialBalance = await request(baseUrl, "/api/accounting/trial-balance", ["accounting"]);
        if (trialBalance.response.status !== 200 || trialBalance.payload.balanced !== true || Math.abs(Number(trialBalance.payload.totalDebit) - Number(trialBalance.payload.totalCredit)) >= 0.005) throw new Error("ACCOUNTING_TRIAL_BALANCE_API_FAILED");
        const currencyChange = await request(baseUrl, "/api/accounting/settings/currency", ["accounting"], "PUT", { baseCurrencyCode: "IRR" });
        if (currencyChange.response.status !== 409 || currencyChange.payload.error !== "BASE_CURRENCY_LOCKED") throw new Error("BASE_CURRENCY_MUTATION_WAS_NOT_LOCKED");
        const otherToken = token(otherTenant, "test-accounting", ["accounting"]);
        const otherInvoiceResponse = await fetch(`${baseUrl}/api/invoices`, { headers: { authorization: `Bearer ${otherToken}` } });
        const otherInvoiceBody = await otherInvoiceResponse.json() as { invoices?: unknown[] };
        if (otherInvoiceResponse.status !== 200 || otherInvoiceBody.invoices?.length) throw new Error("INVOICE_TENANT_ISOLATION_FAILED");

        console.log("POSTGRES SUPPLIER -> PURCHASE -> GOODS RECEIPT -> INVOICE -> PAYMENT: PASS");
        console.log("POSTGRES SALES INVOICE -> CUSTOMER PAYMENT -> SALES RETURN -> REFUND: PASS");
        console.log("POSTGRES PURCHASE RETURN -> SUPPLIER CREDIT -> REFUND: PASS");
        console.log("POSTGRES STOCK ADJUSTMENT AND VALUATION: PASS");
        console.log("POSTGRES DOUBLE-ENTRY JOURNAL BALANCE: PASS");
        console.log("POSTGRES TRIAL BALANCE AND BASE CURRENCY LOCK: PASS");
        console.log("POSTGRES IDEMPOTENCY AND STOCK ROLLBACK: PASS");
        console.log("POSTGRES TRADE CYCLE TENANT ISOLATION: PASS");
        console.log("POSTGRES TRADE CYCLE INTEGRATION TEST: PASS");
    } finally {
        if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        await closeSharedDatabase().catch(() => undefined);
        try {
            if (didMigrate) {
                await database.transaction(async client => {
                    await client.query("DELETE FROM payments WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM return_document_items WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM return_documents WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM invoice_items WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM goods_receipt_items WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM goods_receipts WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM invoices WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM purchase_order_items WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM purchase_orders WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM stock_adjustments WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM journal_lines WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM journal_entries WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM stock_movements WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM sales_orders WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM sales_leads WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM customers WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM products WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM suppliers WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM accounting_accounts WHERE tenant_id=$1", [tenantId]);
                    await client.query("DELETE FROM tenant_registry WHERE tenant_id=$1", [tenantId]);
                });
            }
        } finally {
            await database.close();
        }
    }
}

void run().catch(error => {
    console.error("POSTGRES TRADE CYCLE INTEGRATION TEST: FAIL", error instanceof Error ? error.message : "UNKNOWN_ERROR");
    process.exitCode = 1;
});

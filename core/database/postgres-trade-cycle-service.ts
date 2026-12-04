import { createHash, randomUUID } from "node:crypto";
import { QueryResultRow, PoolClient } from "pg";
import { PostgresDatabase } from "./postgres-database";
import { PostgresProductRepository } from "./postgres-product-repository";

export interface TradeItemInput {
    productId: string;
    quantity: number;
    unitCost?: number;
}

export interface ReceiveItemInput {
    purchaseOrderLine: number;
    quantity: number;
}

export interface ReturnItemInput {
    sourceLine: number;
    quantity: number;
}

export interface TradeActorContext {
    tenantId: string;
    actorId: string;
}

interface SupplierRow extends QueryResultRow {
    payload: Record<string, unknown>;
}

interface PurchaseOrderRow extends QueryResultRow {
    id: string;
    supplier_id: string;
    status: string;
    currency_code: string;
    total: string | number;
    request_hash: string;
    payload: Record<string, unknown>;
}

interface PurchaseOrderItemRow extends QueryResultRow {
    line_number: number;
    product_id: string;
    quantity: number;
    received_quantity: number;
    unit_cost: string | number;
}

interface ReceiptRow extends QueryResultRow {
    id: string;
    purchase_order_id: string;
    supplier_id: string;
    total: string | number;
    request_hash: string;
    invoice_id: string | null;
    payload: Record<string, unknown>;
}

interface InvoiceRow extends QueryResultRow {
    id: string;
    invoice_type: "sales" | "purchase";
    source_type: "sales_order" | "goods_receipt";
    source_id: string;
    customer_id: string | null;
    supplier_id: string | null;
    total: string | number;
    amount_paid: string | number;
    amount_credited: string | number;
    status: string;
    payload: Record<string, unknown>;
}

interface InvoiceItemRow extends QueryResultRow {
    line_number: number;
    product_id: string;
    description: string;
    quantity: number;
    returned_quantity: number;
    unit_price: string | number;
    cost_unit_price: string | number;
}

interface GoodsReceiptItemRow extends QueryResultRow {
    line_number: number;
    product_id: string;
    quantity: number;
    returned_quantity: number;
    unit_cost: string | number;
}

interface ReturnRow extends QueryResultRow {
    id: string;
    return_type: "sales" | "purchase";
    total: string | number;
    refund_due: string | number;
    refunded_amount: string | number;
    request_hash: string;
    payload: Record<string, unknown>;
}

interface ProductCostRow extends QueryResultRow {
    stock: number;
    cost_price: string | number;
}

interface SalesOrderSourceRow extends QueryResultRow {
    id: string;
    customer_id: string;
    total: string | number;
    currency_code: string;
    payload: Record<string, unknown>;
}

interface SalesOrderItemSourceRow extends QueryResultRow {
    line_number: number;
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: string | number;
    cost_unit_price: string | number;
}

const BASE_ACCOUNTS = [
    ["1000", "Cash", "asset", "debit"],
    ["1010", "Bank", "asset", "debit"],
    ["1100", "Accounts receivable", "asset", "debit"],
    ["1200", "Inventory", "asset", "debit"],
    ["1300", "Supplier advances", "asset", "debit"],
    ["2000", "Accounts payable", "liability", "credit"],
    ["2100", "Goods received not invoiced", "liability", "credit"],
    ["2200", "Customer credits", "liability", "credit"],
    ["4000", "Sales revenue", "revenue", "credit"],
    ["4050", "Sales returns", "contra_revenue", "debit"],
    ["4100", "Inventory adjustment gain", "revenue", "credit"],
    ["5000", "Cost of goods sold", "expense", "debit"],
    ["5100", "Inventory adjustment loss", "expense", "debit"]
] as const;

function requiredText(value: unknown, code: string, maxLength = 128): string {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) throw new Error(code);
    return value.trim();
}

function moneyMinor(value: unknown, code = "AMOUNT_INVALID"): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(code);
    const result = Math.round(value * 100);
    if (!Number.isSafeInteger(result) || Math.abs(value - result / 100) > 0.000001) throw new Error(code);
    return result;
}

function dbMinor(value: string | number): number {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) throw new Error("DATABASE_AMOUNT_INVALID");
    const minor = Math.round(number * 100);
    if (!Number.isSafeInteger(minor)) throw new Error("DATABASE_AMOUNT_OUT_OF_RANGE");
    return minor;
}

function moneyText(minor: number): string {
    if (!Number.isSafeInteger(minor) || minor < 0) throw new Error("AMOUNT_OUT_OF_RANGE");
    return (minor / 100).toFixed(2);
}

function hash(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function makeStatus(total: number, paid: number, credited: number): string {
    if (credited >= total && total > 0) return "credited";
    if (credited > 0) return "partially_credited";
    if (paid >= total && total > 0) return "paid";
    if (paid > 0) return "partially_paid";
    return "issued";
}

function mapPayload<T extends Record<string, unknown>>(payload: T): T {
    return { ...payload };
}

function normalizeItems(items: readonly TradeItemInput[]): Array<{ productId: string; quantity: number; unitCostMinor?: number }> {
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new Error("PURCHASE_ORDER_ITEMS_INVALID");
    const merged = new Map<string, { quantity: number; unitCostMinor?: number }>();
    for (const item of items) {
        const productId = requiredText(item?.productId, "PRODUCT_ID_INVALID");
        if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1_000_000) throw new Error("QUANTITY_INVALID");
        const unitCostMinor = item.unitCost === undefined ? undefined : moneyMinor(item.unitCost, "UNIT_COST_INVALID");
        const current = merged.get(productId);
        if (current && current.unitCostMinor !== unitCostMinor) throw new Error("DUPLICATE_PRODUCT_COST_MISMATCH");
        const quantity = (current?.quantity ?? 0) + item.quantity;
        if (!Number.isSafeInteger(quantity) || quantity > 1_000_000) throw new Error("QUANTITY_INVALID");
        merged.set(productId, { quantity, unitCostMinor });
    }
    return [...merged.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([productId, value]) => ({ productId, ...value }));
}

function normalizeReturnItems(items: readonly ReturnItemInput[]): Array<{ sourceLine: number; quantity: number }> {
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new Error("RETURN_ITEMS_INVALID");
    const merged = new Map<number, number>();
    for (const item of items) {
        if (!Number.isSafeInteger(item?.sourceLine) || item.sourceLine < 1 || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1_000_000) {
            throw new Error("RETURN_ITEM_INVALID");
        }
        const quantity = (merged.get(item.sourceLine) ?? 0) + item.quantity;
        if (!Number.isSafeInteger(quantity)) throw new Error("RETURN_ITEM_INVALID");
        merged.set(item.sourceLine, quantity);
    }
    return [...merged.entries()].sort(([a], [b]) => a - b).map(([sourceLine, quantity]) => ({ sourceLine, quantity }));
}

export class PostgresTradeCycleService {
    private readonly products: PostgresProductRepository;

    constructor(private readonly database: PostgresDatabase) {
        this.products = new PostgresProductRepository(database);
    }

    async configureBaseCurrency(context: TradeActorContext, currencyCodeInput: string): Promise<Record<string, unknown>> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const currencyCode = requiredText(currencyCodeInput, "CURRENCY_CODE_INVALID", 12).toUpperCase();
        if (!/^[A-Z]{3,12}$/.test(currencyCode)) throw new Error("CURRENCY_CODE_INVALID");
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("INSERT INTO accounting_settings (tenant_id,base_currency_code,updated_by) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO NOTHING", [tenantId, currencyCode, actorId]);
            const existing = await client.query<{ base_currency_code: string }>("SELECT base_currency_code FROM accounting_settings WHERE tenant_id=$1 FOR UPDATE", [tenantId]);
            const current = existing.rows[0]?.base_currency_code;
            if (current && current !== currencyCode) {
                const activity = await client.query<{ count: string }>(
                    `SELECT (
                        (SELECT count(*) FROM journal_entries WHERE tenant_id=$1) +
                        (SELECT count(*) FROM purchase_orders WHERE tenant_id=$1) +
                        (SELECT count(*) FROM sales_orders WHERE tenant_id=$1) +
                        (SELECT count(*) FROM invoices WHERE tenant_id=$1) +
                        (SELECT count(*) FROM goods_receipts WHERE tenant_id=$1)
                    )::text AS count`, [tenantId]
                );
                if (Number(activity.rows[0]?.count ?? 0) > 0) throw new Error("BASE_CURRENCY_LOCKED");
                await client.query("UPDATE accounting_settings SET base_currency_code=$2,updated_by=$3,updated_at=now() WHERE tenant_id=$1", [tenantId, currencyCode, actorId]);
            }
            return { tenantId, baseCurrencyCode: currencyCode, updatedBy: actorId };
        });
    }

    async getAccountingSettings(tenantIdInput: string): Promise<Record<string, unknown> | null> {
        const tenantId = requiredText(tenantIdInput, "TENANT_ID_INVALID");
        const result = await this.database.query<{ base_currency_code: string; updated_by: string; updated_at: Date }>("SELECT base_currency_code,updated_by,updated_at FROM accounting_settings WHERE tenant_id=$1", [tenantId]);
        const row = result.rows[0];
        return row ? { tenantId, baseCurrencyCode: row.base_currency_code, updatedBy: row.updated_by, updatedAt: row.updated_at } : null;
    }

    async createSupplier(context: TradeActorContext, input: { name: string; phone?: string; email?: string; taxId?: string; address?: string; externalCode?: string }): Promise<Record<string, unknown>> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const name = requiredText(input.name, "SUPPLIER_NAME_REQUIRED", 200);
        const fields = {
            phone: input.phone === undefined ? undefined : requiredText(input.phone, "SUPPLIER_PHONE_INVALID", 64),
            email: input.email === undefined ? undefined : requiredText(input.email, "SUPPLIER_EMAIL_INVALID", 254),
            taxId: input.taxId === undefined ? undefined : requiredText(input.taxId, "SUPPLIER_TAX_ID_INVALID", 128),
            address: input.address === undefined ? undefined : requiredText(input.address, "SUPPLIER_ADDRESS_INVALID", 1000),
            externalCode: input.externalCode === undefined ? undefined : requiredText(input.externalCode, "SUPPLIER_CODE_INVALID", 64)
        };
        const supplier = { id: randomUUID(), tenantId, name, ...fields, createdBy: actorId, createdAt: new Date().toISOString() };
        try {
            return await this.database.transaction(async client => {
                await this.database.ensureTenant(client, tenantId);
                if (fields.externalCode !== undefined || fields.taxId !== undefined) {
                    const duplicate = await client.query<{ id: string }>(
                        "SELECT id FROM suppliers WHERE tenant_id=$1 AND ((($2::text IS NOT NULL) AND external_code=$2) OR (($3::text IS NOT NULL) AND tax_id=$3)) LIMIT 1 FOR UPDATE",
                        [tenantId, fields.externalCode ?? null, fields.taxId ?? null]
                    );
                    if (duplicate.rows[0]) throw new Error("SUPPLIER_ALREADY_EXISTS");
                }
                await client.query(
                    `INSERT INTO suppliers (tenant_id, id, name, phone, email, tax_id, address, external_code, payload)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
                    [tenantId, supplier.id, name, fields.phone ?? null, fields.email ?? null, fields.taxId ?? null, fields.address ?? null, fields.externalCode ?? null, JSON.stringify(supplier)]
                );
                return supplier;
            });
        } catch (error) {
            const databaseError = error as { code?: unknown; constraint?: unknown };
            if (databaseError?.code === "23505" && String(databaseError.constraint ?? "").startsWith("suppliers_tenant_")) {
                throw new Error("SUPPLIER_ALREADY_EXISTS");
            }
            throw error;
        }
    }

    async listSuppliers(tenantId: string, limit = 100): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        const result = await this.database.query<SupplierRow>(
            "SELECT payload FROM suppliers WHERE tenant_id = $1 AND is_active = true ORDER BY created_at DESC, id LIMIT $2",
            [validTenant, limit]
        );
        return result.rows.map(row => mapPayload(row.payload));
    }

    async createPurchaseOrder(context: TradeActorContext, input: { supplierId: string; requestKey: string; currencyCode: string; notes?: string; items: readonly TradeItemInput[] }): Promise<{ purchaseOrder: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const supplierId = requiredText(input.supplierId, "SUPPLIER_ID_INVALID");
        const requestKey = requiredText(input.requestKey, "IDEMPOTENCY_KEY_REQUIRED");
        const currencyCode = requiredText(input.currencyCode, "CURRENCY_CODE_INVALID", 12).toUpperCase();
        if (!/^[A-Z]{3,12}$/.test(currencyCode)) throw new Error("CURRENCY_CODE_INVALID");
        const notes = input.notes === undefined ? undefined : requiredText(input.notes, "PURCHASE_ORDER_NOTES_INVALID", 2000);
        const items = normalizeItems(input.items);
        if (items.some(item => item.unitCostMinor === undefined)) throw new Error("UNIT_COST_REQUIRED");
        const requestHash = hash({ tenantId, supplierId, currencyCode, notes: notes ?? null, items });
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("INSERT INTO accounting_settings (tenant_id,base_currency_code,updated_by) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO NOTHING", [tenantId, currencyCode, actorId]);
            const accountingSetting = await client.query<{ base_currency_code: string }>("SELECT base_currency_code FROM accounting_settings WHERE tenant_id=$1 FOR UPDATE", [tenantId]);
            if (accountingSetting.rows[0]?.base_currency_code !== currencyCode) throw new Error("TENANT_CURRENCY_MISMATCH");
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`purchase-order:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>(
                "SELECT payload, request_hash FROM purchase_orders WHERE tenant_id = $1 AND request_key = $2 FOR UPDATE", [tenantId, requestKey]
            );
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { purchaseOrder: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const supplier = await client.query<{ id: string }>("SELECT id FROM suppliers WHERE tenant_id = $1 AND id = $2 AND is_active = true FOR KEY SHARE", [tenantId, supplierId]);
            if (!supplier.rows[0]) throw new Error("SUPPLIER_NOT_FOUND");
            const poId = randomUUID();
            const now = new Date().toISOString();
            let totalMinor = 0;
            const itemPayload: Array<Record<string, unknown>> = [];
            for (let index = 0; index < items.length; index++) {
                const item = items[index];
                const product = await client.query<{ id: string }>("SELECT id FROM products WHERE tenant_id = $1 AND id = $2 FOR KEY SHARE", [tenantId, item.productId]);
                if (!product.rows[0]) throw new Error("PRODUCT_NOT_FOUND");
                const unitCostMinor = item.unitCostMinor as number;
                const lineMinor = unitCostMinor * item.quantity;
                if (!Number.isSafeInteger(lineMinor) || !Number.isSafeInteger(totalMinor + lineMinor)) throw new Error("PURCHASE_ORDER_TOTAL_OUT_OF_RANGE");
                totalMinor += lineMinor;
                itemPayload.push({ lineNumber: index + 1, productId: item.productId, quantity: item.quantity, receivedQuantity: 0, unitCost: unitCostMinor / 100, lineTotal: lineMinor / 100 });
            }
            const po = { id: poId, tenantId, supplierId, status: "draft", currencyCode, total: totalMinor / 100, notes, items: itemPayload, createdBy: actorId, createdAt: now };
            await client.query(
                `INSERT INTO purchase_orders (tenant_id,id,supplier_id,status,currency_code,total,request_key,request_hash,payload,created_by,created_at)
                 VALUES ($1,$2,$3,'draft',$4,$5,$6,$7,$8::jsonb,$9,$10)`,
                [tenantId, poId, supplierId, currencyCode, moneyText(totalMinor), requestKey, requestHash, JSON.stringify(po), actorId, now]
            );
            for (const value of itemPayload) {
                await client.query(
                    `INSERT INTO purchase_order_items (tenant_id,purchase_order_id,line_number,product_id,quantity,received_quantity,unit_cost,line_total)
                     VALUES ($1,$2,$3,$4,$5,0,$6,$7)`,
                    [tenantId, poId, value.lineNumber, value.productId, value.quantity, value.unitCost, value.lineTotal]
                );
            }
            return { purchaseOrder: po, replayed: false };
        });
    }

    async confirmPurchaseOrder(context: TradeActorContext, purchaseOrderId: string): Promise<Record<string, unknown>> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const id = requiredText(purchaseOrderId, "PURCHASE_ORDER_ID_INVALID");
        return this.database.transaction(async client => {
            const result = await client.query<PurchaseOrderRow>("SELECT id,supplier_id,status,currency_code,total,request_hash,payload FROM purchase_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, id]);
            const row = result.rows[0];
            if (!row) throw new Error("PURCHASE_ORDER_NOT_FOUND");
            if (row.status !== "draft") throw new Error("PURCHASE_ORDER_INVALID_STATE");
            const payload = { ...row.payload, status: "confirmed", confirmedBy: context.actorId, confirmedAt: new Date().toISOString() };
            await client.query("UPDATE purchase_orders SET status='confirmed', payload=$3::jsonb, updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, id, JSON.stringify(payload)]);
            return payload;
        });
    }

    async receivePurchaseOrder(context: TradeActorContext, purchaseOrderId: string, requestKeyInput: string, itemsInput: readonly ReceiveItemInput[]): Promise<{ receipt: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const purchaseOrderIdValue = requiredText(purchaseOrderId, "PURCHASE_ORDER_ID_INVALID");
        const requestKey = requiredText(requestKeyInput, "IDEMPOTENCY_KEY_REQUIRED");
        if (!Array.isArray(itemsInput) || itemsInput.length < 1 || itemsInput.length > 100) throw new Error("RECEIPT_ITEMS_INVALID");
        const merged = new Map<number, number>();
        for (const item of itemsInput) {
            if (!Number.isSafeInteger(item?.purchaseOrderLine) || item.purchaseOrderLine < 1 || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1_000_000) throw new Error("RECEIPT_ITEM_INVALID");
            const qty = (merged.get(item.purchaseOrderLine) ?? 0) + item.quantity;
            if (!Number.isSafeInteger(qty)) throw new Error("RECEIPT_ITEM_INVALID");
            merged.set(item.purchaseOrderLine, qty);
        }
        const items = [...merged.entries()].sort(([a], [b]) => a - b).map(([purchaseOrderLine, quantity]) => ({ purchaseOrderLine, quantity }));
        const requestHash = hash({ tenantId, purchaseOrderId: purchaseOrderIdValue, items });
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`goods-receipt:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM goods_receipts WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { receipt: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const poResult = await client.query<PurchaseOrderRow>("SELECT id,supplier_id,status,currency_code,total,request_hash,payload FROM purchase_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, purchaseOrderIdValue]);
            const po = poResult.rows[0];
            if (!po) throw new Error("PURCHASE_ORDER_NOT_FOUND");
            if (po.status !== "confirmed" && po.status !== "partially_received") throw new Error("PURCHASE_ORDER_NOT_RECEIVABLE");
            const poLines = await client.query<PurchaseOrderItemRow>("SELECT line_number,product_id,quantity,received_quantity,unit_cost FROM purchase_order_items WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY line_number FOR UPDATE", [tenantId, purchaseOrderIdValue]);
            const receiptId = randomUUID();
            const now = new Date().toISOString();
            const receiptPayloadItems: Array<Record<string, unknown>> = [];
            let receiptMinor = 0;
            for (const requested of items) {
                const poLine = poLines.rows.find(line => line.line_number === requested.purchaseOrderLine);
                if (!poLine) throw new Error("PURCHASE_ORDER_LINE_NOT_FOUND");
                const remaining = Number(poLine.quantity) - Number(poLine.received_quantity);
                if (requested.quantity > remaining) throw new Error("RECEIPT_EXCEEDS_ORDERED_QUANTITY");
                const unitCostMinor = dbMinor(poLine.unit_cost);
                const lineMinor = unitCostMinor * requested.quantity;
                if (!Number.isSafeInteger(lineMinor) || !Number.isSafeInteger(receiptMinor + lineMinor)) throw new Error("RECEIPT_TOTAL_OUT_OF_RANGE");
                receiptMinor += lineMinor;
                const productCost = await client.query<ProductCostRow>("SELECT stock,cost_price FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, poLine.product_id]);
                if (!productCost.rows[0]) throw new Error("PRODUCT_NOT_FOUND");
                const priorStock = Number(productCost.rows[0].stock);
                const priorCostMinor = dbMinor(productCost.rows[0].cost_price);
                const newStock = priorStock + requested.quantity;
                const weightedCost = newStock === 0 ? unitCostMinor : Math.round((priorStock * priorCostMinor + requested.quantity * unitCostMinor) / newStock);
                await this.products.recordStockMovement({ id: poLine.product_id, tenantId, actorId, type: "receive", quantity: requested.quantity, reason: `Purchase receipt ${receiptId}`, requestKey: `purchase-receipt:${receiptId}:${requested.purchaseOrderLine}` });
                await client.query("UPDATE products SET cost_price=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, poLine.product_id, moneyText(weightedCost)]);
                await client.query("UPDATE purchase_order_items SET received_quantity=received_quantity+$3 WHERE tenant_id=$1 AND purchase_order_id=$2 AND line_number=$4", [tenantId, purchaseOrderIdValue, requested.quantity, requested.purchaseOrderLine]);
                const receiptItem = { lineNumber: requested.purchaseOrderLine, productId: poLine.product_id, quantity: requested.quantity, unitCost: unitCostMinor / 100, lineTotal: lineMinor / 100 };
                receiptPayloadItems.push(receiptItem);
            }
            const updatedLines = await client.query<{ line_number: number; quantity: number; received_quantity: number }>("SELECT line_number,quantity,received_quantity FROM purchase_order_items WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY line_number", [tenantId, purchaseOrderIdValue]);
            const fullyReceived = updatedLines.rows.every(line => Number(line.received_quantity) === Number(line.quantity));
            const nextPoStatus = fullyReceived ? "received" : "partially_received";
            const lineProgress = new Map(updatedLines.rows.map(line => [Number(line.line_number), Number(line.received_quantity)]));
            const priorItems = Array.isArray(po.payload.items) ? po.payload.items as Array<Record<string, unknown>> : [];
            const poPayload = { ...po.payload, status: nextPoStatus, items: priorItems.map(item => ({ ...item, receivedQuantity: lineProgress.get(Number(item.lineNumber)) ?? 0 })), updatedAt: now };
            await client.query("UPDATE purchase_orders SET status=$3,payload=$4::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, purchaseOrderIdValue, nextPoStatus, JSON.stringify(poPayload)]);
            const receipt = { id: receiptId, tenantId, purchaseOrderId: purchaseOrderIdValue, supplierId: po.supplier_id, status: "posted", currencyCode: po.currency_code, total: receiptMinor / 100, items: receiptPayloadItems, receivedBy: actorId, receivedAt: now };
            await client.query("INSERT INTO goods_receipts (tenant_id,id,purchase_order_id,supplier_id,status,currency_code,total,request_key,request_hash,payload,received_by,received_at) VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9::jsonb,$10,$11)", [tenantId, receiptId, purchaseOrderIdValue, po.supplier_id, po.currency_code, moneyText(receiptMinor), requestKey, requestHash, JSON.stringify(receipt), actorId, now]);
            for (const item of receiptPayloadItems) {
                await client.query("INSERT INTO goods_receipt_items (tenant_id,goods_receipt_id,line_number,product_id,quantity,returned_quantity,unit_cost,line_total) VALUES ($1,$2,$3,$4,$5,0,$6,$7)", [tenantId, receiptId, item.lineNumber, item.productId, item.quantity, item.unitCost, item.lineTotal]);
            }
            await this.postJournal(client, tenantId, "goods_receipt", receiptId, actorId, `Goods receipt ${receiptId}`, [
                { account: "1200", debit: receiptMinor, credit: 0 },
                { account: "2100", debit: 0, credit: receiptMinor }
            ]);
            return { receipt, replayed: false };
        });
    }

    async createPurchaseInvoice(context: TradeActorContext, receiptIdInput: string, invoiceNumberInput?: string): Promise<{ invoice: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const receiptId = requiredText(receiptIdInput, "GOODS_RECEIPT_ID_INVALID");
        const invoiceNumber = invoiceNumberInput === undefined ? `PINV-${randomUUID().slice(0, 12).toUpperCase()}` : requiredText(invoiceNumberInput, "INVOICE_NUMBER_INVALID", 64);
        return this.database.transaction(async client => {
            const receiptResult = await client.query<ReceiptRow>("SELECT id,purchase_order_id,supplier_id,total,request_hash,invoice_id,payload FROM goods_receipts WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, receiptId]);
            const receipt = receiptResult.rows[0];
            if (!receipt) throw new Error("GOODS_RECEIPT_NOT_FOUND");
            if (receipt.invoice_id) {
                const prior = await client.query<{ payload: Record<string, unknown> }>("SELECT payload FROM invoices WHERE tenant_id=$1 AND id=$2", [tenantId, receipt.invoice_id]);
                if (prior.rows[0]) return { invoice: mapPayload(prior.rows[0].payload), replayed: true };
                throw new Error("GOODS_RECEIPT_INVOICE_LINK_BROKEN");
            }
            const items = await client.query<GoodsReceiptItemRow>("SELECT line_number,product_id,quantity,returned_quantity,unit_cost FROM goods_receipt_items WHERE tenant_id=$1 AND goods_receipt_id=$2 ORDER BY line_number", [tenantId, receiptId]);
            const invoiceId = randomUUID();
            let totalMinor = 0;
            const now = new Date().toISOString();
            const invoiceItems = items.rows.map(item => {
                const netQuantity = Number(item.quantity) - Number(item.returned_quantity);
                const unitMinor = dbMinor(item.unit_cost);
                const lineMinor = unitMinor * netQuantity;
                totalMinor += lineMinor;
                return { lineNumber: item.line_number, productId: item.product_id, description: item.product_id, quantity: netQuantity, returnedQuantity: 0, unitPrice: unitMinor / 100, costUnitPrice: 0, lineTotal: lineMinor / 100 };
            }).filter(item => item.quantity > 0);
            if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || invoiceItems.length === 0) throw new Error("NO_INVOICEABLE_RECEIPT_VALUE");
            const invoice = { id: invoiceId, tenantId, invoiceNumber, invoiceType: "purchase", sourceType: "goods_receipt", sourceId: receiptId, supplierId: receipt.supplier_id, currencyCode: (receipt.payload.currencyCode as string) ?? "XXX", total: totalMinor / 100, amountPaid: 0, amountCredited: 0, balanceDue: totalMinor / 100, status: "issued", items: invoiceItems, issuedBy: actorId, issuedAt: now };
            await client.query("INSERT INTO invoices (tenant_id,id,invoice_number,invoice_type,source_type,source_id,supplier_id,currency_code,total,amount_paid,amount_credited,status,payload,issued_by,issued_at) VALUES ($1,$2,$3,'purchase','goods_receipt',$4,$5,$6,$7,0,0,'issued',$8::jsonb,$9,$10)", [tenantId, invoiceId, invoiceNumber, receiptId, receipt.supplier_id, invoice.currencyCode, moneyText(totalMinor), JSON.stringify(invoice), actorId, now]);
            for (const item of invoiceItems) {
                await client.query("INSERT INTO invoice_items (tenant_id,invoice_id,line_number,source_line_number,product_id,description,quantity,returned_quantity,unit_price,cost_unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10)", [tenantId, invoiceId, item.lineNumber, item.lineNumber, item.productId, item.description, item.quantity, item.returnedQuantity, item.unitPrice, item.lineTotal]);
            }
            await client.query("UPDATE goods_receipts SET invoice_id=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, receiptId, invoiceId]);
            await this.postJournal(client, tenantId, "purchase_invoice", invoiceId, actorId, `Supplier invoice ${invoiceNumber}`, [
                { account: "2100", debit: totalMinor, credit: 0 },
                { account: "2000", debit: 0, credit: totalMinor }
            ]);
            return { invoice, replayed: false };
        });
    }

    async createSalesInvoice(context: TradeActorContext, orderIdInput: string, invoiceNumberInput?: string): Promise<{ invoice: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const orderId = requiredText(orderIdInput, "SALES_ORDER_ID_INVALID");
        const invoiceNumber = invoiceNumberInput === undefined ? `SINV-${randomUUID().slice(0, 12).toUpperCase()}` : requiredText(invoiceNumberInput, "INVOICE_NUMBER_INVALID", 64);
        return this.database.transaction(async client => {
            const orderResult = await client.query<SalesOrderSourceRow>("SELECT id,customer_id,total,currency_code,payload FROM sales_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, orderId]);
            const order = orderResult.rows[0];
            if (!order) throw new Error("SALES_ORDER_NOT_FOUND");
            const currencyCode = requiredText(order.currency_code || "XXX", "CURRENCY_CODE_INVALID", 12).toUpperCase();
            if (!/^[A-Z]{3,12}$/.test(currencyCode)) throw new Error("CURRENCY_CODE_INVALID");
            await client.query("INSERT INTO accounting_settings (tenant_id,base_currency_code,updated_by) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO NOTHING", [tenantId, currencyCode, actorId]);
            const setting = await client.query<{ base_currency_code: string }>("SELECT base_currency_code FROM accounting_settings WHERE tenant_id=$1", [tenantId]);
            if (!setting.rows[0] || setting.rows[0].base_currency_code !== currencyCode) throw new Error("TENANT_CURRENCY_MISMATCH");
            const existing = await client.query<{ payload: Record<string, unknown> }>("SELECT payload FROM invoices WHERE tenant_id=$1 AND invoice_type='sales' AND source_type='sales_order' AND source_id=$2", [tenantId, orderId]);
            if (existing.rows[0]) return { invoice: mapPayload(existing.rows[0].payload), replayed: true };
            const orderItems = await client.query<SalesOrderItemSourceRow>(
                `SELECT soi.line_number,soi.product_id,soi.product_name,soi.quantity,soi.unit_price,
                        COALESCE(NULLIF(soi.cost_unit_price,0),p.cost_price) AS cost_unit_price
                 FROM sales_order_items soi JOIN products p ON p.tenant_id=soi.tenant_id AND p.id=soi.product_id
                 WHERE soi.tenant_id=$1 AND soi.order_id=$2 ORDER BY soi.line_number`, [tenantId, orderId]
            );
            if (orderItems.rows.length === 0) throw new Error("SALES_ORDER_ITEMS_MISSING");
            const invoiceId = randomUUID();
            const totalMinor = dbMinor(order.total);
            let cogsMinor = 0;
            const now = new Date().toISOString();
            const items = orderItems.rows.map(item => {
                const unitPriceMinor = dbMinor(item.unit_price);
                const costMinor = dbMinor(item.cost_unit_price);
                const lineMinor = unitPriceMinor * Number(item.quantity);
                cogsMinor += costMinor * Number(item.quantity);
                if (!Number.isSafeInteger(lineMinor) || !Number.isSafeInteger(cogsMinor)) throw new Error("SALES_INVOICE_TOTAL_OUT_OF_RANGE");
                return { lineNumber: item.line_number, sourceLine: item.line_number, productId: item.product_id, description: item.product_name, quantity: Number(item.quantity), returnedQuantity: 0, unitPrice: unitPriceMinor / 100, costUnitPrice: costMinor / 100, lineTotal: lineMinor / 100 };
            });
            if (!Number.isSafeInteger(cogsMinor)) throw new Error("COGS_OUT_OF_RANGE");
            if (items.reduce((sum, item) => sum + Math.round(item.lineTotal * 100), 0) !== totalMinor) throw new Error("SALES_ORDER_TOTAL_MISMATCH");
            const invoice = { id: invoiceId, tenantId, invoiceNumber, invoiceType: "sales", sourceType: "sales_order", sourceId: orderId, customerId: order.customer_id, currencyCode, total: totalMinor / 100, amountPaid: 0, amountCredited: 0, balanceDue: totalMinor / 100, status: "issued", items, issuedBy: actorId, issuedAt: now };
            await client.query("INSERT INTO invoices (tenant_id,id,invoice_number,invoice_type,source_type,source_id,customer_id,currency_code,total,amount_paid,amount_credited,status,payload,issued_by,issued_at) VALUES ($1,$2,$3,'sales','sales_order',$4,$5,$6,$7,0,0,'issued',$8::jsonb,$9,$10)", [tenantId, invoiceId, invoiceNumber, orderId, order.customer_id, currencyCode, moneyText(totalMinor), JSON.stringify(invoice), actorId, now]);
            for (const item of items) {
                await client.query("INSERT INTO invoice_items (tenant_id,invoice_id,line_number,source_line_number,product_id,description,quantity,returned_quantity,unit_price,cost_unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10)", [tenantId, invoiceId, item.lineNumber, item.sourceLine, item.productId, item.description, item.quantity, item.unitPrice, item.costUnitPrice, item.lineTotal]);
            }
            await this.postJournal(client, tenantId, "sales_invoice", invoiceId, actorId, `Sales invoice ${invoiceNumber}`, [
                { account: "1100", debit: totalMinor, credit: 0 },
                { account: "4000", debit: 0, credit: totalMinor },
                { account: "5000", debit: cogsMinor, credit: 0 },
                { account: "1200", debit: 0, credit: cogsMinor }
            ]);
            return { invoice, replayed: false };
        });
    }

    async payInvoice(context: TradeActorContext, invoiceIdInput: string, amountInput: number, methodInput: "cash" | "bank", requestKeyInput: string): Promise<{ payment: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const invoiceId = requiredText(invoiceIdInput, "INVOICE_ID_INVALID");
        const requestKey = requiredText(requestKeyInput, "IDEMPOTENCY_KEY_REQUIRED");
        const amountMinor = moneyMinor(amountInput);
        if (amountMinor <= 0) throw new Error("PAYMENT_AMOUNT_INVALID");
        const method = methodInput;
        if (method !== "cash" && method !== "bank") throw new Error("PAYMENT_METHOD_INVALID");
        const requestHash = hash({ tenantId, invoiceId, amountMinor, method });
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`invoice-payment:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM payments WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { payment: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const invoiceResult = await client.query<InvoiceRow>("SELECT id,invoice_type,source_type,source_id,customer_id,supplier_id,total,amount_paid,amount_credited,status,payload FROM invoices WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, invoiceId]);
            const invoice = invoiceResult.rows[0];
            if (!invoice) throw new Error("INVOICE_NOT_FOUND");
            const totalMinor = dbMinor(invoice.total);
            const paidMinor = dbMinor(invoice.amount_paid);
            const creditedMinor = dbMinor(invoice.amount_credited);
            const dueMinor = Math.max(0, totalMinor - paidMinor - creditedMinor);
            if (amountMinor > dueMinor) throw new Error("PAYMENT_EXCEEDS_INVOICE_BALANCE");
            const paymentType = invoice.invoice_type === "sales" ? "customer_receipt" : "supplier_payment";
            const cashAccount = method === "bank" ? "1010" : "1000";
            const paymentId = randomUUID();
            const now = new Date().toISOString();
            const payment = { id: paymentId, tenantId, invoiceId, paymentType, currencyCode: invoice.payload.currencyCode ?? "XXX", amount: amountMinor / 100, method, requestKey, actorId, paidAt: now };
            await client.query("INSERT INTO payments (tenant_id,id,invoice_id,return_id,payment_type,amount,method,request_key,request_hash,payload,created_by,created_at) VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)", [tenantId, paymentId, invoiceId, paymentType, moneyText(amountMinor), method, requestKey, requestHash, JSON.stringify(payment), actorId, now]);
            const nextPaid = paidMinor + amountMinor;
            const nextStatus = makeStatus(totalMinor, nextPaid, creditedMinor);
            const nextPayload = { ...invoice.payload, amountPaid: nextPaid / 100, balanceDue: Math.max(0, totalMinor - nextPaid - creditedMinor) / 100, status: nextStatus, updatedAt: now };
            await client.query("UPDATE invoices SET amount_paid=$3,status=$4,payload=$5::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, invoiceId, moneyText(nextPaid), nextStatus, JSON.stringify(nextPayload)]);
            const journalLines = invoice.invoice_type === "sales"
                ? [{ account: cashAccount, debit: amountMinor, credit: 0 }, { account: "1100", debit: 0, credit: amountMinor }]
                : [{ account: "2000", debit: amountMinor, credit: 0 }, { account: cashAccount, debit: 0, credit: amountMinor }];
            await this.postJournal(client, tenantId, "payment", paymentId, actorId, `Payment ${paymentId}`, journalLines);
            return { payment, replayed: false };
        });
    }

    async createSalesReturn(context: TradeActorContext, invoiceIdInput: string, requestKeyInput: string, itemsInput: readonly ReturnItemInput[], reasonInput: string): Promise<{ returnDocument: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const invoiceId = requiredText(invoiceIdInput, "INVOICE_ID_INVALID");
        const requestKey = requiredText(requestKeyInput, "IDEMPOTENCY_KEY_REQUIRED");
        const reason = requiredText(reasonInput, "RETURN_REASON_REQUIRED", 1000);
        const requested = normalizeReturnItems(itemsInput);
        const requestHash = hash({ tenantId, invoiceId, requested, reason });
        return this.database.transaction(async client => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`sales-return:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM return_documents WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { returnDocument: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const invoiceResult = await client.query<InvoiceRow>("SELECT id,invoice_type,source_type,source_id,customer_id,supplier_id,total,amount_paid,amount_credited,status,payload FROM invoices WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, invoiceId]);
            const invoice = invoiceResult.rows[0];
            if (!invoice || invoice.invoice_type !== "sales" || invoice.source_type !== "sales_order") throw new Error("SALES_INVOICE_NOT_FOUND");
            const lines = await client.query<InvoiceItemRow>("SELECT line_number,product_id,description,quantity,returned_quantity,unit_price,cost_unit_price FROM invoice_items WHERE tenant_id=$1 AND invoice_id=$2 ORDER BY line_number FOR UPDATE", [tenantId, invoiceId]);
            const returnId = randomUUID();
            const payloadItems: Array<Record<string, unknown>> = [];
            let amountMinor = 0;
            let costMinor = 0;
            for (const requestedItem of requested) {
                const line = lines.rows.find(row => row.line_number === requestedItem.sourceLine);
                if (!line || requestedItem.quantity > Number(line.quantity) - Number(line.returned_quantity)) throw new Error("RETURN_EXCEEDS_INVOICED_QUANTITY");
                const unitMinor = dbMinor(line.unit_price);
                const costUnitMinor = dbMinor(line.cost_unit_price);
                const lineMinor = unitMinor * requestedItem.quantity;
                const lineCostMinor = costUnitMinor * requestedItem.quantity;
                amountMinor += lineMinor;
                costMinor += lineCostMinor;
                await client.query("UPDATE invoice_items SET returned_quantity=returned_quantity+$4 WHERE tenant_id=$1 AND invoice_id=$2 AND line_number=$3", [tenantId, invoiceId, line.line_number, requestedItem.quantity]);
                const productCost = await client.query<ProductCostRow>("SELECT stock,cost_price FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, line.product_id]);
                if (!productCost.rows[0]) throw new Error("PRODUCT_NOT_FOUND");
                const beforeStock = Number(productCost.rows[0].stock);
                const beforeCost = dbMinor(productCost.rows[0].cost_price);
                await this.products.recordStockMovement({ id: line.product_id, tenantId, actorId, type: "receive", quantity: requestedItem.quantity, reason: `Sales return ${returnId}`, requestKey: `sales-return:${returnId}:${line.line_number}` });
                const afterStock = beforeStock + requestedItem.quantity;
                const weightedCost = afterStock > 0 ? Math.round((beforeStock * beforeCost + requestedItem.quantity * costUnitMinor) / afterStock) : costUnitMinor;
                await client.query("UPDATE products SET cost_price=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, line.product_id, moneyText(weightedCost)]);
                payloadItems.push({ sourceLine: line.line_number, productId: line.product_id, description: line.description, quantity: requestedItem.quantity, unitPrice: unitMinor / 100, costUnitPrice: costUnitMinor / 100, lineTotal: lineMinor / 100 });
            }
            const totalMinor = dbMinor(invoice.total);
            const paidMinor = dbMinor(invoice.amount_paid);
            const alreadyCredited = dbMinor(invoice.amount_credited);
            const newCreditMinor = alreadyCredited + amountMinor;
            if (newCreditMinor > totalMinor) throw new Error("RETURN_EXCEEDS_INVOICE_TOTAL");
            const availableAr = Math.max(0, totalMinor - paidMinor - alreadyCredited);
            const arOffset = Math.min(amountMinor, availableAr);
            const customerCredit = amountMinor - arOffset;
            const now = new Date().toISOString();
            const returnDocument = { id: returnId, tenantId, returnType: "sales", sourceDocumentId: invoice.source_id, invoiceId, currencyCode: invoice.payload.currencyCode ?? "XXX", amount: amountMinor / 100, costAmount: costMinor / 100, refundDue: customerCredit / 100, refundedAmount: 0, reason, items: payloadItems, status: "posted", postedBy: actorId, postedAt: now };
            await client.query("INSERT INTO return_documents (tenant_id,id,return_type,source_document_id,invoice_id,total,cost_total,refund_due,refunded_amount,request_key,request_hash,payload,created_by,created_at) VALUES ($1,$2,'sales',$3,$4,$5,$6,$7,0,$8,$9,$10::jsonb,$11,$12)", [tenantId, returnId, invoice.source_id, invoiceId, moneyText(amountMinor), moneyText(costMinor), moneyText(customerCredit), requestKey, requestHash, JSON.stringify(returnDocument), actorId, now]);
            for (const item of payloadItems) await client.query("INSERT INTO return_document_items (tenant_id,return_id,line_number,product_id,source_line_number,quantity,unit_price,cost_unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [tenantId, returnId, item.sourceLine, item.productId, item.sourceLine, item.quantity, item.unitPrice, item.costUnitPrice, item.lineTotal]);
            const nextStatus = makeStatus(totalMinor, paidMinor, newCreditMinor);
            const nextPayload = { ...invoice.payload, amountCredited: newCreditMinor / 100, balanceDue: Math.max(0, totalMinor - paidMinor - newCreditMinor) / 100, status: nextStatus, updatedAt: now };
            await client.query("UPDATE invoices SET amount_credited=$3,status=$4,payload=$5::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, invoiceId, moneyText(newCreditMinor), nextStatus, JSON.stringify(nextPayload)]);
            await this.postJournal(client, tenantId, "sales_return", returnId, actorId, `Sales return ${returnId}`, [
                { account: "4050", debit: amountMinor, credit: 0 },
                { account: "1100", debit: 0, credit: arOffset },
                { account: "2200", debit: 0, credit: customerCredit },
                { account: "1200", debit: costMinor, credit: 0 },
                { account: "5000", debit: 0, credit: costMinor }
            ]);
            return { returnDocument, replayed: false };
        });
    }

    async createPurchaseReturn(context: TradeActorContext, receiptIdInput: string, requestKeyInput: string, itemsInput: readonly ReturnItemInput[], reasonInput: string): Promise<{ returnDocument: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const receiptId = requiredText(receiptIdInput, "GOODS_RECEIPT_ID_INVALID");
        const requestKey = requiredText(requestKeyInput, "IDEMPOTENCY_KEY_REQUIRED");
        const reason = requiredText(reasonInput, "RETURN_REASON_REQUIRED", 1000);
        const requested = normalizeReturnItems(itemsInput);
        const requestHash = hash({ tenantId, receiptId, requested, reason });
        return this.database.transaction(async client => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`purchase-return:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM return_documents WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { returnDocument: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const receiptResult = await client.query<ReceiptRow>("SELECT id,purchase_order_id,supplier_id,total,request_hash,invoice_id,payload FROM goods_receipts WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, receiptId]);
            const receipt = receiptResult.rows[0];
            if (!receipt) throw new Error("GOODS_RECEIPT_NOT_FOUND");
            const lines = await client.query<GoodsReceiptItemRow>("SELECT line_number,product_id,quantity,returned_quantity,unit_cost FROM goods_receipt_items WHERE tenant_id=$1 AND goods_receipt_id=$2 ORDER BY line_number FOR UPDATE", [tenantId, receiptId]);
            const returnId = randomUUID();
            const payloadItems: Array<Record<string, unknown>> = [];
            let amountMinor = 0;
            for (const requestedItem of requested) {
                const line = lines.rows.find(row => row.line_number === requestedItem.sourceLine);
                if (!line || requestedItem.quantity > Number(line.quantity) - Number(line.returned_quantity)) throw new Error("RETURN_EXCEEDS_RECEIVED_QUANTITY");
                const unitMinor = dbMinor(line.unit_cost);
                const lineMinor = unitMinor * requestedItem.quantity;
                amountMinor += lineMinor;
                const currentProduct = await client.query<ProductCostRow>("SELECT stock,cost_price FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, line.product_id]);
                if (!currentProduct.rows[0] || Number(currentProduct.rows[0].stock) < requestedItem.quantity) throw new Error("INSUFFICIENT_STOCK_FOR_PURCHASE_RETURN");
                await client.query("UPDATE goods_receipt_items SET returned_quantity=returned_quantity+$4 WHERE tenant_id=$1 AND goods_receipt_id=$2 AND line_number=$3", [tenantId, receiptId, line.line_number, requestedItem.quantity]);
                await this.products.recordStockMovement({ id: line.product_id, tenantId, actorId, type: "issue", quantity: requestedItem.quantity, reason: `Purchase return ${returnId}`, requestKey: `purchase-return:${returnId}:${line.line_number}` });
                const afterStock = Number(currentProduct.rows[0].stock) - requestedItem.quantity;
                const remainingValue = Number(currentProduct.rows[0].stock) * dbMinor(currentProduct.rows[0].cost_price) - lineMinor;
                if (remainingValue < 0) throw new Error("PURCHASE_RETURN_COST_EXCEEDS_INVENTORY_CARRYING_VALUE");
                if (afterStock > 0) await client.query("UPDATE products SET cost_price=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, line.product_id, moneyText(Math.round(remainingValue / afterStock))]);
                payloadItems.push({ sourceLine: line.line_number, productId: line.product_id, quantity: requestedItem.quantity, unitCost: unitMinor / 100, lineTotal: lineMinor / 100 });
            }
            const now = new Date().toISOString();
            let payableOffset = 0;
            let supplierAdvance = 0;
            if (receipt.invoice_id) {
                const invoiceResult = await client.query<InvoiceRow>("SELECT id,invoice_type,source_type,source_id,customer_id,supplier_id,total,amount_paid,amount_credited,status,payload FROM invoices WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, receipt.invoice_id]);
                const invoice = invoiceResult.rows[0];
                if (!invoice || invoice.invoice_type !== "purchase") throw new Error("PURCHASE_INVOICE_LINK_BROKEN");
                const remaining = Math.max(0, dbMinor(invoice.total) - dbMinor(invoice.amount_paid) - dbMinor(invoice.amount_credited));
                payableOffset = Math.min(amountMinor, remaining);
                supplierAdvance = amountMinor - payableOffset;
                const newCredit = dbMinor(invoice.amount_credited) + amountMinor;
                if (newCredit > dbMinor(invoice.total)) throw new Error("RETURN_EXCEEDS_INVOICE_TOTAL");
                const nextStatus = makeStatus(dbMinor(invoice.total), dbMinor(invoice.amount_paid), newCredit);
                const nextPayload = { ...invoice.payload, amountCredited: newCredit / 100, balanceDue: Math.max(0, dbMinor(invoice.total) - dbMinor(invoice.amount_paid) - newCredit) / 100, status: nextStatus, updatedAt: now };
                await client.query("UPDATE invoices SET amount_credited=$3,status=$4,payload=$5::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, invoice.id, moneyText(newCredit), nextStatus, JSON.stringify(nextPayload)]);
                for (const item of payloadItems) {
                    await client.query("UPDATE invoice_items SET returned_quantity=returned_quantity+$3 WHERE tenant_id=$1 AND invoice_id=$2 AND source_line_number=$4", [tenantId, invoice.id, item.quantity, item.sourceLine]);
                }
            }
            const returnDocument = { id: returnId, tenantId, returnType: "purchase", sourceDocumentId: receiptId, receiptId, invoiceId: receipt.invoice_id, currencyCode: receipt.payload.currencyCode ?? "XXX", amount: amountMinor / 100, refundDue: supplierAdvance / 100, refundedAmount: 0, reason, items: payloadItems, status: "posted", postedBy: actorId, postedAt: now };
            await client.query("INSERT INTO return_documents (tenant_id,id,return_type,source_document_id,invoice_id,total,cost_total,refund_due,refunded_amount,request_key,request_hash,payload,created_by,created_at) VALUES ($1,$2,'purchase',$3,$4,$5,$5,$6,0,$7,$8,$9::jsonb,$10,$11)", [tenantId, returnId, receiptId, receipt.invoice_id, moneyText(amountMinor), moneyText(supplierAdvance), requestKey, requestHash, JSON.stringify(returnDocument), actorId, now]);
            for (const item of payloadItems) await client.query("INSERT INTO return_document_items (tenant_id,return_id,line_number,product_id,source_line_number,quantity,unit_price,cost_unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8)", [tenantId, returnId, item.sourceLine, item.productId, item.sourceLine, item.quantity, item.unitCost, item.lineTotal]);
            const grniOffset = receipt.invoice_id ? 0 : amountMinor;
            await this.postJournal(client, tenantId, "purchase_return", returnId, actorId, `Purchase return ${returnId}`, [
                { account: "2000", debit: payableOffset, credit: 0 },
                { account: "1300", debit: supplierAdvance, credit: 0 },
                { account: "2100", debit: grniOffset, credit: 0 },
                { account: "1200", debit: 0, credit: amountMinor }
            ]);
            return { returnDocument, replayed: false };
        });
    }

    async settleReturn(context: TradeActorContext, returnIdInput: string, amountInput: number, method: "cash" | "bank", requestKeyInput: string): Promise<{ payment: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const returnId = requiredText(returnIdInput, "RETURN_ID_INVALID");
        const requestKey = requiredText(requestKeyInput, "IDEMPOTENCY_KEY_REQUIRED");
        const amountMinor = moneyMinor(amountInput);
        if (amountMinor <= 0) throw new Error("PAYMENT_AMOUNT_INVALID");
        if (method !== "cash" && method !== "bank") throw new Error("PAYMENT_METHOD_INVALID");
        const requestHash = hash({ tenantId, returnId, amountMinor, method });
        return this.database.transaction(async client => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`return-settlement:${tenantId}:${requestKey}`]);
            const prior = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM payments WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (prior.rows[0]) {
                if (prior.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { payment: mapPayload(prior.rows[0].payload), replayed: true };
            }
            const result = await client.query<ReturnRow>("SELECT id,return_type,total,refund_due,refunded_amount,request_hash,payload FROM return_documents WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, returnId]);
            const row = result.rows[0];
            if (!row) throw new Error("RETURN_NOT_FOUND");
            const due = Math.max(0, dbMinor(row.refund_due) - dbMinor(row.refunded_amount));
            if (amountMinor > due) throw new Error("RETURN_SETTLEMENT_EXCEEDS_CREDIT");
            const paymentType = row.return_type === "sales" ? "customer_refund" : "supplier_refund";
            const paymentId = randomUUID();
            const now = new Date().toISOString();
            const payment = { id: paymentId, tenantId, returnId, paymentType, currencyCode: row.payload.currencyCode ?? "XXX", amount: amountMinor / 100, method, requestKey, actorId, paidAt: now };
            await client.query("INSERT INTO payments (tenant_id,id,invoice_id,return_id,payment_type,amount,method,request_key,request_hash,payload,created_by,created_at) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)", [tenantId, paymentId, returnId, paymentType, moneyText(amountMinor), method, requestKey, requestHash, JSON.stringify(payment), actorId, now]);
            const nextRefunded = dbMinor(row.refunded_amount) + amountMinor;
            const nextPayload = { ...row.payload, refundedAmount: nextRefunded / 100, settlementStatus: nextRefunded >= dbMinor(row.refund_due) ? "settled" : "partially_settled", updatedAt: now };
            await client.query("UPDATE return_documents SET refunded_amount=$3,payload=$4::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, returnId, moneyText(nextRefunded), JSON.stringify(nextPayload)]);
            const cashAccount = method === "bank" ? "1010" : "1000";
            const journalLines = row.return_type === "sales"
                ? [{ account: "2200", debit: amountMinor, credit: 0 }, { account: cashAccount, debit: 0, credit: amountMinor }]
                : [{ account: cashAccount, debit: amountMinor, credit: 0 }, { account: "1300", debit: 0, credit: amountMinor }];
            await this.postJournal(client, tenantId, "return_settlement", paymentId, actorId, `Return settlement ${paymentId}`, journalLines);
            return { payment, replayed: false };
        });
    }

    async adjustStock(context: TradeActorContext, input: { productId: string; countedQuantity: number; reason: string; requestKey: string }): Promise<{ adjustment: Record<string, unknown>; replayed: boolean }> {
        const tenantId = requiredText(context.tenantId, "TENANT_ID_INVALID");
        const actorId = requiredText(context.actorId, "ACTOR_ID_INVALID");
        const productId = requiredText(input.productId, "PRODUCT_ID_INVALID");
        const reason = requiredText(input.reason, "STOCK_ADJUSTMENT_REASON_REQUIRED", 1000);
        const requestKey = requiredText(input.requestKey, "IDEMPOTENCY_KEY_REQUIRED");
        if (!Number.isSafeInteger(input.countedQuantity) || input.countedQuantity < 0 || input.countedQuantity > 2_000_000_000) throw new Error("COUNTED_QUANTITY_INVALID");
        const requestHash = hash({ tenantId, productId, countedQuantity: input.countedQuantity, reason });
        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`stock-adjustment:${tenantId}:${requestKey}`]);
            const existing = await client.query<{ payload: Record<string, unknown>; request_hash: string }>("SELECT payload,request_hash FROM stock_adjustments WHERE tenant_id=$1 AND request_key=$2 FOR UPDATE", [tenantId, requestKey]);
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { adjustment: mapPayload(existing.rows[0].payload), replayed: true };
            }
            const product = await client.query<ProductCostRow>("SELECT stock,cost_price FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, productId]);
            if (!product.rows[0]) throw new Error("PRODUCT_NOT_FOUND");
            const before = Number(product.rows[0].stock);
            const delta = input.countedQuantity - before;
            if (delta === 0) throw new Error("NO_STOCK_ADJUSTMENT_REQUIRED");
            const id = randomUUID();
            await this.products.recordStockMovement({
                id: productId, tenantId, actorId, type: delta > 0 ? "receive" : "issue", quantity: Math.abs(delta),
                reason, requestKey: `stock-adjustment:${id}`
            });
            const costMinor = dbMinor(product.rows[0].cost_price) * Math.abs(delta);
            if (!Number.isSafeInteger(costMinor)) throw new Error("STOCK_ADJUSTMENT_VALUE_OUT_OF_RANGE");
            let journalId: string | null = null;
            if (costMinor > 0) {
                journalId = await this.postJournal(client, tenantId, "stock_adjustment", id, actorId, `Stock adjustment ${productId}: ${reason}`, delta > 0
                    ? [{ account: "1200", debit: costMinor, credit: 0 }, { account: "4100", debit: 0, credit: costMinor }]
                    : [{ account: "5100", debit: costMinor, credit: 0 }, { account: "1200", debit: 0, credit: costMinor }]);
            }
            const now = new Date().toISOString();
            const adjustment = { id, tenantId, productId, quantityBefore: before, quantityAfter: input.countedQuantity, delta, value: costMinor / 100, reason, journalId, actorId, createdAt: now };
            await client.query("INSERT INTO stock_adjustments (tenant_id,id,product_id,quantity_before,quantity_after,delta,reason,request_key,request_hash,journal_id,payload,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)", [tenantId, id, productId, before, input.countedQuantity, delta, reason, requestKey, requestHash, journalId, JSON.stringify(adjustment), actorId, now]);
            return { adjustment, replayed: false };
        });
    }

    async listPurchaseOrders(tenantId: string, limit = 100): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        const result = await this.database.query<{ payload: Record<string, unknown> }>(
            "SELECT payload FROM purchase_orders WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2", [validTenant, limit]
        );
        return result.rows.map(row => mapPayload(row.payload));
    }

    async listGoodsReceipts(tenantId: string, limit = 100): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        const result = await this.database.query<{ payload: Record<string, unknown> }>(
            "SELECT payload FROM goods_receipts WHERE tenant_id=$1 ORDER BY received_at DESC,id DESC LIMIT $2", [validTenant, limit]
        );
        return result.rows.map(row => mapPayload(row.payload));
    }

    async listReturns(tenantId: string, limit = 100, returnType?: "sales" | "purchase"): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        if (returnType !== undefined && returnType !== "sales" && returnType !== "purchase") throw new Error("RETURN_TYPE_INVALID");
        const result = await this.database.query<{ payload: Record<string, unknown> }>(
            `SELECT payload FROM return_documents WHERE tenant_id=$1 AND ($2::text IS NULL OR return_type=$2)
             ORDER BY created_at DESC,id DESC LIMIT $3`, [validTenant, returnType ?? null, limit]
        );
        return result.rows.map(row => mapPayload(row.payload));
    }

    async listInvoices(tenantId: string, limit = 100): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        const result = await this.database.query<{ payload: Record<string, unknown> }>("SELECT payload FROM invoices WHERE tenant_id=$1 ORDER BY issued_at DESC,id DESC LIMIT $2", [validTenant, limit]);
        return result.rows.map(row => mapPayload(row.payload));
    }

    async getTrialBalance(tenantId: string): Promise<Array<Record<string, unknown>>> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        const result = await this.database.query<{
            account_code: string; name: string; account_type: string; normal_balance: string;
            total_debit: string | number; total_credit: string | number;
        }>(
            `SELECT a.account_code,a.name,a.account_type,a.normal_balance,
                    COALESCE(sum(l.debit),0)::numeric(18,2) AS total_debit,
                    COALESCE(sum(l.credit),0)::numeric(18,2) AS total_credit
             FROM accounting_accounts a
             LEFT JOIN journal_lines l ON l.tenant_id=a.tenant_id AND l.account_code=a.account_code
             WHERE a.tenant_id=$1
             GROUP BY a.tenant_id,a.account_code,a.name,a.account_type,a.normal_balance
             ORDER BY a.account_code`, [validTenant]
        );
        return result.rows.map(row => {
            const debit = Number(row.total_debit);
            const credit = Number(row.total_credit);
            return { accountCode: row.account_code, name: row.name, accountType: row.account_type, normalBalance: row.normal_balance, totalDebit: debit, totalCredit: credit, balance: row.normal_balance === "debit" ? debit - credit : credit - debit };
        });
    }

    async listJournalEntries(tenantId: string, limit = 100): Promise<Record<string, unknown>[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("LIMIT_INVALID");
        const result = await this.database.query<{ journal: Record<string, unknown>; lines: Array<Record<string, unknown>> }>(
            `SELECT to_jsonb(j) AS journal,
                    COALESCE((
                        SELECT jsonb_agg(to_jsonb(l) ORDER BY l.line_number)
                        FROM journal_lines l
                        WHERE l.tenant_id=j.tenant_id AND l.journal_id=j.id
                    ), '[]'::jsonb) AS lines
             FROM journal_entries j
             WHERE j.tenant_id=$1
             ORDER BY j.created_at DESC,j.id DESC
             LIMIT $2`, [validTenant, limit]
        );
        return result.rows.map(row => ({ ...row.journal, lines: row.lines }));
    }

    private async postJournal(client: PoolClient, tenantId: string, sourceType: string, sourceId: string, actorId: string, description: string, inputLines: Array<{ account: string; debit: number; credit: number }>): Promise<string | null> {
        const lines = inputLines.filter(line => line.debit !== 0 || line.credit !== 0);
        const debit = lines.reduce((sum, line) => sum + line.debit, 0);
        const credit = lines.reduce((sum, line) => sum + line.credit, 0);
        if (debit === 0 && credit === 0) return null;
        if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit !== credit || debit <= 0) throw new Error("ACCOUNTING_JOURNAL_UNBALANCED");
        for (const [code, name, accountType, normalBalance] of BASE_ACCOUNTS) {
            await client.query("INSERT INTO accounting_accounts (tenant_id,account_code,name,account_type,normal_balance) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,account_code) DO NOTHING", [tenantId, code, name, accountType, normalBalance]);
        }
        const id = randomUUID();
        const now = new Date().toISOString();
        await client.query("INSERT INTO journal_entries (tenant_id,id,source_type,source_id,description,status,created_by,created_at,posted_at) VALUES ($1,$2,$3,$4,$5,'posted',$6,$7,$7)", [tenantId, id, sourceType, sourceId, description.slice(0, 500), actorId, now]);
        for (let index = 0; index < lines.length; index++) {
            const line = lines[index];
            if (line.debit < 0 || line.credit < 0 || (line.debit > 0 && line.credit > 0)) throw new Error("ACCOUNTING_JOURNAL_LINE_INVALID");
            await client.query("INSERT INTO journal_lines (tenant_id,journal_id,line_number,account_code,debit,credit) VALUES ($1,$2,$3,$4,$5,$6)", [tenantId, id, index + 1, line.account, moneyText(line.debit), moneyText(line.credit)]);
        }
        return id;
    }
}

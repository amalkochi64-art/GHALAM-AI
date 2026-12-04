import { createHash, randomUUID } from "node:crypto";
import { QueryResultRow } from "pg";
import { Product } from "../product/models/product-model";
import { PostgresProductRepository } from "./postgres-product-repository";
import { PostgresDatabase } from "./postgres-database";

export interface SalesOrderItemInput {
    productId: string;
    quantity: number;
}

export interface SalesOrderItem {
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    costUnitPrice: number;
    lineTotal: number;
}

export interface SalesOrder {
    id: string;
    tenantId: string;
    customerId: string;
    leadId?: string;
    actorId: string;
    status: "confirmed";
    total: number;
    currencyCode: string;
    items: SalesOrderItem[];
    createdAt: Date;
}

export interface CreateSalesOrderInput {
    tenantId: string;
    customerId: string;
    leadId?: string;
    actorId: string;
    requestKey: string;
    currencyCode?: string;
    items: readonly SalesOrderItemInput[];
}

export interface CreateSalesOrderResult {
    order: SalesOrder;
    replayed: boolean;
}

interface OrderRow extends QueryResultRow {
    payload: SalesOrder;
    request_hash: string;
}

interface ProductRow extends QueryResultRow {
    payload: Product;
    price: number | string;
    cost_price: number | string;
}

interface LeadRow extends QueryResultRow {
    customer_id: string;
    stage: string;
}

function requiredText(value: unknown, code: string, maxLength = 128): string {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) throw new Error(code);
    return value.trim();
}

function toMinorUnits(value: number): number {
    if (!Number.isFinite(value) || value < 0) throw new Error("PRODUCT_PRICE_INVALID");
    const minor = Math.round(value * 100);
    if (!Number.isSafeInteger(minor) || Math.abs(value - minor / 100) > 0.000001) {
        throw new Error("PRODUCT_PRICE_PRECISION_INVALID");
    }
    return minor;
}

function fromRow(row: OrderRow): SalesOrder {
    const payload = row.payload;
    return {
        ...payload,
        total: Number(payload.total),
        currencyCode: typeof payload.currencyCode === "string" ? payload.currencyCode : "XXX",
        createdAt: new Date(payload.createdAt),
        items: payload.items.map(item => ({
            ...item,
            unitPrice: Number(item.unitPrice),
            costUnitPrice: Number(item.costUnitPrice ?? 0),
            lineTotal: Number(item.lineTotal)
        }))
    };
}

function normalizeItems(items: readonly SalesOrderItemInput[]): SalesOrderItemInput[] {
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new Error("SALES_ORDER_ITEMS_INVALID");
    const quantities = new Map<string, number>();
    for (const item of items) {
        const productId = requiredText(item?.productId, "SALES_ORDER_PRODUCT_ID_INVALID");
        if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1_000_000) {
            throw new Error("SALES_ORDER_QUANTITY_INVALID");
        }
        const next = (quantities.get(productId) ?? 0) + item.quantity;
        if (!Number.isSafeInteger(next) || next > 1_000_000) throw new Error("SALES_ORDER_QUANTITY_INVALID");
        quantities.set(productId, next);
    }
    return [...quantities.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([productId, quantity]) => ({ productId, quantity }));
}

/**
 * PostgreSQL-only order writer. The order header, lines, lead conversion, and
 * inventory issues share one database transaction. Any failure rolls all of
 * them back; request keys make retries safe.
 */
export class PostgresSalesOrderService {
    private readonly products: PostgresProductRepository;

    constructor(private readonly database: PostgresDatabase) {
        this.products = new PostgresProductRepository(database);
    }

    async create(input: CreateSalesOrderInput): Promise<CreateSalesOrderResult> {
        const tenantId = requiredText(input.tenantId, "TENANT_ID_INVALID");
        const customerId = requiredText(input.customerId, "CUSTOMER_ID_INVALID");
        const actorId = requiredText(input.actorId, "ACTOR_ID_INVALID");
        const requestKey = requiredText(input.requestKey, "IDEMPOTENCY_KEY_REQUIRED");
        const leadId = input.leadId === undefined ? undefined : requiredText(input.leadId, "SALES_LEAD_ID_INVALID");
        const currencyCode = requiredText(input.currencyCode ?? "XXX", "CURRENCY_CODE_INVALID", 12).toUpperCase();
        if (!/^[A-Z]{3,12}$/.test(currencyCode)) throw new Error("CURRENCY_CODE_INVALID");
        const items = normalizeItems(input.items);
        const requestHash = createHash("sha256").update(JSON.stringify({ tenantId, customerId, leadId: leadId ?? null, actorId, currencyCode, items })).digest("hex");
        const legacyRequestHash = createHash("sha256").update(JSON.stringify({ tenantId, customerId, leadId: leadId ?? null, actorId, items })).digest("hex");

        return this.database.transaction(async client => {
            await this.database.ensureTenant(client, tenantId);
            await client.query("INSERT INTO accounting_settings (tenant_id,base_currency_code,updated_by) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO NOTHING", [tenantId, currencyCode, actorId]);
            const accountingSetting = await client.query<{ base_currency_code: string }>("SELECT base_currency_code FROM accounting_settings WHERE tenant_id=$1 FOR UPDATE", [tenantId]);
            if (accountingSetting.rows[0]?.base_currency_code !== currencyCode) throw new Error("TENANT_CURRENCY_MISMATCH");
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`sales-order:${tenantId}:${requestKey}`]);

            const existing = await client.query<OrderRow>(
                "SELECT payload, request_hash FROM sales_orders WHERE tenant_id = $1 AND request_key = $2 FOR UPDATE",
                [tenantId, requestKey]
            );
            if (existing.rows[0]) {
                if (existing.rows[0].request_hash !== requestHash && existing.rows[0].request_hash !== legacyRequestHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                return { order: fromRow(existing.rows[0]), replayed: true };
            }

            const customer = await client.query<{ id: string }>(
                "SELECT id FROM customers WHERE tenant_id = $1 AND id = $2 FOR KEY SHARE",
                [tenantId, customerId]
            );
            if (!customer.rows[0]) throw new Error("CUSTOMER_NOT_FOUND");

            if (leadId) {
                const lead = await client.query<LeadRow>(
                    "SELECT customer_id, stage FROM sales_leads WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                    [tenantId, leadId]
                );
                if (!lead.rows[0]) throw new Error("SALES_LEAD_NOT_FOUND");
                if (lead.rows[0].customer_id !== customerId) throw new Error("SALES_LEAD_CUSTOMER_MISMATCH");
                if (lead.rows[0].stage !== "proposal" && lead.rows[0].stage !== "negotiation") {
                    throw new Error("SALES_LEAD_NOT_READY_FOR_ORDER");
                }
            }

            // Lock products in a stable order so two multi-line orders cannot deadlock
            // merely because their request line order differs.
            const pricedItems: SalesOrderItem[] = [];
            let totalMinor = 0;
            for (const item of items) {
                const productResult = await client.query<ProductRow>(
                    "SELECT payload, price, cost_price FROM products WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
                    [tenantId, item.productId]
                );
                const productRow = productResult.rows[0];
                if (!productRow?.payload) throw new Error("PRODUCT_NOT_FOUND");
                // The numeric(18,2) column is authoritative for a monetary snapshot.
                const unitMinor = toMinorUnits(Number(productRow.price));
                const lineMinor = unitMinor * item.quantity;
                if (!Number.isSafeInteger(lineMinor) || !Number.isSafeInteger(totalMinor + lineMinor)) {
                    throw new Error("SALES_ORDER_TOTAL_OUT_OF_RANGE");
                }
                totalMinor += lineMinor;
                pricedItems.push({
                    productId: item.productId,
                    productName: productRow.payload.name,
                    quantity: item.quantity,
                    unitPrice: unitMinor / 100,
                    costUnitPrice: Number(productRow.cost_price) || 0,
                    lineTotal: lineMinor / 100
                });
            }

            const order: SalesOrder = {
                id: randomUUID(),
                tenantId,
                customerId,
                ...(leadId && { leadId }),
                actorId,
                status: "confirmed",
                total: totalMinor / 100,
                currencyCode,
                items: pricedItems,
                createdAt: new Date()
            };

            await client.query(
                `INSERT INTO sales_orders (
                    tenant_id, id, customer_id, lead_id, actor_id, status, currency_code,
                    request_key, request_hash, total, created_at, payload
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
                [tenantId, order.id, customerId, leadId ?? null, actorId, order.status, currencyCode,
                    requestKey, requestHash, order.total, order.createdAt, JSON.stringify(order)]
            );

            for (let index = 0; index < pricedItems.length; index++) {
                const item = pricedItems[index];
                await this.products.recordStockMovement({
                    id: item.productId,
                    tenantId,
                    actorId,
                    type: "issue",
                    quantity: item.quantity,
                    reason: `Sales order ${order.id}`,
                    requestKey: `sale:${order.id}:${index + 1}`
                });
                await client.query(
                    `INSERT INTO sales_order_items (
                        tenant_id, order_id, line_number, product_id, product_name,
                        quantity, unit_price, line_total, cost_unit_price
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                    [tenantId, order.id, index + 1, item.productId, item.productName,
                        item.quantity, item.unitPrice, item.lineTotal, item.costUnitPrice]
                );
            }

            if (leadId) {
                const updatedLead = await client.query<{ id: string }>(
                    `UPDATE sales_leads
                     SET stage = 'won', value = $3,
                         payload = jsonb_set(jsonb_set(payload, '{stage}', to_jsonb('won'::text)), '{value}', to_jsonb($3::numeric)),
                         updated_at = now()
                     WHERE tenant_id = $1 AND id = $2 AND stage IN ('proposal', 'negotiation')
                     RETURNING id`,
                    [tenantId, leadId, order.total]
                );
                if (updatedLead.rows.length !== 1) throw new Error("SALES_LEAD_STAGE_CONFLICT");
            }

            return { order, replayed: false };
        });
    }

    async find(tenantId: string, orderId: string): Promise<SalesOrder | undefined> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        const validOrderId = requiredText(orderId, "SALES_ORDER_ID_INVALID");
        const result = await this.database.query<OrderRow>(
            "SELECT payload, request_hash FROM sales_orders WHERE tenant_id = $1 AND id = $2",
            [validTenant, validOrderId]
        );
        return result.rows[0] ? fromRow(result.rows[0]) : undefined;
    }

    async list(tenantId: string, limit = 100, customerId?: string): Promise<SalesOrder[]> {
        const validTenant = requiredText(tenantId, "TENANT_ID_INVALID");
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("SALES_ORDER_LIMIT_INVALID");
        const validCustomer = customerId === undefined ? null : requiredText(customerId, "CUSTOMER_ID_INVALID");
        const result = await this.database.query<OrderRow>(
            `SELECT payload, request_hash FROM sales_orders
             WHERE tenant_id = $1 AND ($2::text IS NULL OR customer_id = $2)
             ORDER BY created_at DESC, id DESC LIMIT $3`,
            [validTenant, validCustomer, limit]
        );
        return result.rows.map(fromRow);
    }
}

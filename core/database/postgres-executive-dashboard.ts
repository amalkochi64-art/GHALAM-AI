import { QueryResultRow } from "pg";
import { PostgresDatabase } from "./postgres-database";

export interface ExecutiveDashboardRange {
    from?: string;
    to?: string;
}

interface DashboardRow extends QueryResultRow {
    sales_orders_count: number;
    purchase_orders_count: number;
    invoice_count: number;
    payment_count: number;
    return_count: number;
    active_employees_count: number;
    active_products_count: number;
    inventory_units: string | number;
    unbalanced_journals_count: number;
    financial_by_currency: Array<Record<string, string | number>>;
    payments_by_currency: Array<Record<string, string | number>>;
    base_currency_code: string | null;
}

function isoDate(value: unknown, code: string): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(code);
    }
    const parsed = new Date(value + "T00:00:00.000Z");
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new Error(code);
    }
    return value;
}

export class PostgresExecutiveDashboard {
    constructor(private readonly database: PostgresDatabase) {}

    async get(tenantIdInput: string, range: ExecutiveDashboardRange = {}): Promise<Record<string, unknown>> {
        if (typeof tenantIdInput !== "string" || !tenantIdInput.trim() || tenantIdInput.trim().length > 128) {
            throw new Error("TENANT_ID_INVALID");
        }
        const tenantId = tenantIdInput.trim();
        const today = new Date().toISOString().slice(0, 10);
        const defaultFrom = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const from = range.from === undefined ? defaultFrom : isoDate(range.from, "DASHBOARD_FROM_DATE_INVALID");
        const to = range.to === undefined ? today : isoDate(range.to, "DASHBOARD_TO_DATE_INVALID");
        if (from > to) throw new Error("DASHBOARD_DATE_RANGE_INVALID");
        const days = (Date.parse(to + "T00:00:00.000Z") - Date.parse(from + "T00:00:00.000Z")) / 86_400_000 + 1;
        if (days > 366) throw new Error("DASHBOARD_DATE_RANGE_TOO_LARGE");

        const result = await this.database.query<DashboardRow>(
            `WITH invoice_summary AS (
                SELECT currency_code,
                    count(*) FILTER (WHERE invoice_type = 'sales')::int AS sales_invoice_count,
                    count(*) FILTER (WHERE invoice_type = 'purchase')::int AS purchase_invoice_count,
                    COALESCE(sum(total) FILTER (WHERE invoice_type = 'sales'), 0)::text AS sales_invoiced,
                    COALESCE(sum(GREATEST(total - amount_paid - amount_credited, 0)) FILTER (WHERE invoice_type = 'sales'), 0)::text AS sales_outstanding,
                    COALESCE(sum(total) FILTER (WHERE invoice_type = 'purchase'), 0)::text AS purchase_invoiced,
                    COALESCE(sum(GREATEST(total - amount_paid - amount_credited, 0)) FILTER (WHERE invoice_type = 'purchase'), 0)::text AS purchase_outstanding
                FROM invoices
                WHERE tenant_id = $1 AND issued_at >= $2::date AND issued_at < ($3::date + interval '1 day')
                GROUP BY currency_code
            ),
            payment_summary AS (
                SELECT COALESCE(invoice.currency_code, return_invoice.currency_code) AS currency_code,
                    count(*) FILTER (WHERE payment_type = 'customer_receipt')::int AS customer_receipt_count,
                    count(*) FILTER (WHERE payment_type = 'supplier_payment')::int AS supplier_payment_count,
                    count(*) FILTER (WHERE payment_type = 'customer_refund')::int AS customer_refund_count,
                    count(*) FILTER (WHERE payment_type = 'supplier_refund')::int AS supplier_refund_count,
                    COALESCE(sum(amount) FILTER (WHERE payment_type = 'customer_receipt'), 0)::text AS customer_receipts,
                    COALESCE(sum(amount) FILTER (WHERE payment_type = 'supplier_payment'), 0)::text AS supplier_payments,
                    COALESCE(sum(amount) FILTER (WHERE payment_type = 'customer_refund'), 0)::text AS customer_refunds,
                    COALESCE(sum(amount) FILTER (WHERE payment_type = 'supplier_refund'), 0)::text AS supplier_refunds
                FROM payments payment
                LEFT JOIN invoices invoice
                    ON invoice.tenant_id = payment.tenant_id AND invoice.id = payment.invoice_id
                LEFT JOIN return_documents return_document
                    ON return_document.tenant_id = payment.tenant_id AND return_document.id = payment.return_id
                LEFT JOIN invoices return_invoice
                    ON return_invoice.tenant_id = return_document.tenant_id AND return_invoice.id = return_document.invoice_id
                WHERE payment.tenant_id = $1 AND payment.created_at >= $2::date
                    AND payment.created_at < ($3::date + interval '1 day')
                GROUP BY COALESCE(invoice.currency_code, return_invoice.currency_code)
            )
            SELECT
                (SELECT count(*)::int FROM sales_orders WHERE tenant_id=$1 AND created_at >= $2::date AND created_at < ($3::date + interval '1 day')) AS sales_orders_count,
                (SELECT count(*)::int FROM purchase_orders WHERE tenant_id=$1 AND created_at >= $2::date AND created_at < ($3::date + interval '1 day')) AS purchase_orders_count,
                (SELECT count(*)::int FROM invoices WHERE tenant_id=$1 AND issued_at >= $2::date AND issued_at < ($3::date + interval '1 day')) AS invoice_count,
                (SELECT count(*)::int FROM payments WHERE tenant_id=$1 AND created_at >= $2::date AND created_at < ($3::date + interval '1 day')) AS payment_count,
                (SELECT count(*)::int FROM return_documents WHERE tenant_id=$1 AND created_at >= $2::date AND created_at < ($3::date + interval '1 day')) AS return_count,
                (SELECT count(*)::int FROM hr_employees WHERE tenant_id=$1 AND status='active') AS active_employees_count,
                (SELECT count(*)::int FROM products WHERE tenant_id=$1 AND is_sample=false) AS active_products_count,
                (SELECT COALESCE(sum(stock),0)::text FROM products WHERE tenant_id=$1 AND is_sample=false) AS inventory_units,
                (SELECT count(*)::int FROM (
                    SELECT journal.id FROM journal_entries journal
                    LEFT JOIN journal_lines line ON line.tenant_id=journal.tenant_id AND line.journal_id=journal.id
                    WHERE journal.tenant_id=$1 AND journal.created_at >= $2::date
                        AND journal.created_at < ($3::date + interval '1 day')
                    GROUP BY journal.id
                    HAVING COALESCE(sum(line.debit), 0) <> COALESCE(sum(line.credit), 0)
                ) unbalanced) AS unbalanced_journals_count,
                COALESCE((SELECT jsonb_agg(to_jsonb(invoice_summary) ORDER BY currency_code) FROM invoice_summary), '[]'::jsonb) AS financial_by_currency,
                COALESCE((SELECT jsonb_agg(to_jsonb(payment_summary) ORDER BY currency_code) FROM payment_summary), '[]'::jsonb) AS payments_by_currency,
                (SELECT base_currency_code FROM accounting_settings WHERE tenant_id=$1) AS base_currency_code`,
            [tenantId, from, to]
        );
        const row = result.rows[0];
        if (!row) throw new Error("DASHBOARD_QUERY_FAILED");
        return {
            tenantId,
            period: { from, to, days },
            currencyCode: row.base_currency_code,
            counts: {
                salesOrders: row.sales_orders_count,
                purchaseOrders: row.purchase_orders_count,
                invoices: row.invoice_count,
                payments: row.payment_count,
                returns: row.return_count,
                activeEmployees: row.active_employees_count,
                activeProducts: row.active_products_count,
                inventoryUnits: String(row.inventory_units)
            },
            financialByCurrency: row.financial_by_currency,
            paymentsByCurrency: row.payments_by_currency,
            accountingIntegrity: {
                unbalancedJournalEntries: row.unbalanced_journals_count,
                balanced: row.unbalanced_journals_count === 0
            }
        };
    }
}

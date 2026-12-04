import { NextFunction, Request, Response } from "express";
import { hasValidJwtConfiguration, verifyAccessToken } from "./jwt-auth";
import { SecurityService } from "../../../core/security/security-service";
import { getOfflineDurableStore } from "../../../core/database/offline-persistence";

interface OfflineRouteRule {
    method: string;
    pattern: RegExp;
    permission: string;
}

// Only business mutations are eligible. Authentication, token, AI execution,
// and arbitrary URLs are deliberately excluded from the offline queue.
const OFFLINE_ROUTE_RULES: OfflineRouteRule[] = [
    { method: "POST", pattern: /^\/api\/products$/, permission: "PRODUCT_CREATE" },
    { method: "PUT", pattern: /^\/api\/products\/[^/]+$/, permission: "PRODUCT_UPDATE" },
    { method: "DELETE", pattern: /^\/api\/products\/[^/]+$/, permission: "PRODUCT_DELETE" },
    { method: "POST", pattern: /^\/api\/products\/[^/]+\/stock-movements$/, permission: "INVENTORY_MOVEMENT" },
    { method: "POST", pattern: /^\/api\/approvals\/[^/]+\/approve$/, permission: "APPROVAL_APPROVE" },
    { method: "POST", pattern: /^\/api\/rag\/knowledge$/, permission: "RAG_WRITE" },
    { method: "POST", pattern: /^\/api\/customers$/, permission: "CUSTOMER_CREATE" },
    { method: "POST", pattern: /^\/api\/sales\/leads$/, permission: "SALES_LEAD_CREATE" },
    { method: "PATCH", pattern: /^\/api\/sales\/leads\/[^/]+\/stage$/, permission: "SALES_LEAD_UPDATE" },
    { method: "POST", pattern: /^\/api\/sales\/orders$/, permission: "SALES_ORDER_CREATE" },
    { method: "POST", pattern: /^\/api\/suppliers$/, permission: "SUPPLIER_CREATE" },
    { method: "POST", pattern: /^\/api\/purchases\/orders$/, permission: "PURCHASE_ORDER_CREATE" },
    { method: "POST", pattern: /^\/api\/purchases\/orders\/[^/]+\/confirm$/, permission: "PURCHASE_ORDER_CONFIRM" },
    { method: "POST", pattern: /^\/api\/purchases\/orders\/[^/]+\/receipts$/, permission: "PURCHASE_RECEIVE" },
    { method: "POST", pattern: /^\/api\/purchases\/receipts\/[^/]+\/invoice$/, permission: "PURCHASE_INVOICE_CREATE" },
    { method: "POST", pattern: /^\/api\/sales\/orders\/[^/]+\/invoice$/, permission: "SALES_INVOICE_CREATE" },
    { method: "POST", pattern: /^\/api\/invoices\/[^/]+\/payments$/, permission: "INVOICE_PAYMENT" },
    { method: "POST", pattern: /^\/api\/sales\/invoices\/[^/]+\/returns$/, permission: "SALES_RETURN_CREATE" },
    { method: "POST", pattern: /^\/api\/purchases\/receipts\/[^/]+\/returns$/, permission: "PURCHASE_RETURN_CREATE" },
    { method: "POST", pattern: /^\/api\/returns\/[^/]+\/settlements$/, permission: "RETURN_SETTLEMENT" },
    { method: "POST", pattern: /^\/api\/inventory\/adjustments$/, permission: "INVENTORY_ADJUSTMENT" },
    { method: "PUT", pattern: /^\/api\/accounting\/settings\/currency$/, permission: "ACCOUNTING_CURRENCY_CONFIGURE" }
];

const security = new SecurityService();

export function offlineQueueMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (process.env.GHALAM_STORAGE_MODE !== "offline-durable") {
        next();
        return;
    }

    const rule = OFFLINE_ROUTE_RULES.find(item => item.method === req.method && item.pattern.test(req.path));
    if (!rule) {
        next();
        return;
    }

    const secret = process.env.JWT_SECRET;
    if (!hasValidJwtConfiguration(secret)) {
        res.status(503).json({ success: false, error: "AUTHENTICATION_NOT_CONFIGURED" });
        return;
    }
    const bearerMatch = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(req.get("authorization") ?? "");
    const principal = bearerMatch ? verifyAccessToken(bearerMatch[1], secret as string) : undefined;
    if (!principal) {
        res.status(401).json({ success: false, error: "UNAUTHENTICATED" });
        return;
    }
    if (!security.checkPermission(principal.roles, rule.permission)) {
        res.status(403).json({ success: false, error: "FORBIDDEN_ACTION" });
        return;
    }

    const idempotencyKey = req.get("Idempotency-Key") ?? "";
    if (!idempotencyKey.trim()) {
        res.status(428).json({
            success: false,
            error: "IDEMPOTENCY_KEY_REQUIRED_FOR_OFFLINE_QUEUE",
            message: "Provide a stable Idempotency-Key and reuse it when retrying the same offline operation."
        });
        return;
    }
    if (req.method !== "DELETE" && (!req.is("application/json") || typeof req.body !== "object" || req.body === null || Array.isArray(req.body))) {
        res.status(415).json({ success: false, error: "OFFLINE_JSON_BODY_REQUIRED" });
        return;
    }

    try {
        const result = getOfflineDurableStore().enqueue({
            tenantId: principal.tenantId,
            actorId: principal.subject,
            actorRoles: principal.roles,
            method: req.method as "POST" | "PUT" | "PATCH" | "DELETE",
            route: req.path,
            idempotencyKey,
            body: req.body ?? {}
        });
        res.status(202).json({
            success: true,
            queued: true,
            durable: true,
            commandId: result.commandId,
            duplicate: result.duplicate,
            status: result.status,
            businessOperationPosted: false,
            message: "Saved to local durable offline queue. It will sync to the PostgreSQL review inbox when the database is available; it is not yet a posted business transaction."
        });
    } catch (error) {
        const code = error instanceof Error ? error.message : "OFFLINE_STORAGE_FAILED";
        const status = code === "IDEMPOTENCY_KEY_REUSED" ? 409 :
            code === "IDEMPOTENCY_KEY_INVALID" || code === "OFFLINE_ROUTE_INVALID" ? 400 :
            code === "OFFLINE_PAYLOAD_TOO_LARGE" ? 413 :
            code === "OFFLINE_QUEUE_STORAGE_LIMIT_REACHED" ? 507 : 503;
        res.status(status).json({ success: false, error: status === 503 ? "OFFLINE_STORAGE_UNAVAILABLE" : code });
    }
}

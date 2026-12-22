import express, {
    NextFunction,
    Request,
    Response
} from "express";
import { randomUUID } from "node:crypto";
import { AuthenticatedPrincipal, hasValidJwtConfiguration, verifyAccessToken } from "./jwt-auth";
import { coreAdapter } from "./core-adapter";
import { ProductService } from "../../../core/product/service/product-service";
import { assertValidProduct, Product } from "../../../core/product/models/product-model";
import { SecurityService } from "../../../core/security/security-service";
import { sharedApprovalService } from "../../../core/admin/approval/service/approval-service";
import { RAGEngine } from "../../../core/rag/engine/rag-engine";
import { CustomerProfileService } from "../../../core/customer/profile/customer-profile-service";
import { sharedAuditStore } from "../../../core/audit/audit-store";
import { AuditEvent, AuditOutcome } from "../../../core/audit/audit-event";
import { getSharedDatabase } from "../../../core/database/shared-database";
import { SalesPipeline } from "../../../core/sales/pipeline/sales-pipeline";
import { SalesLead } from "../../../core/sales/pipeline/sales-lead";
import { PostgresSalesOrderService } from "../../../core/database/postgres-sales-order-service";
import { PostgresTradeCycleService } from "../../../core/database/postgres-trade-cycle-service";
import { PostgresHrRepository } from "../../../core/database/postgres-hr-repository";
import { PostgresExecutiveDashboard } from "../../../core/database/postgres-executive-dashboard";
import { HrEmployeeInput, HrEmploymentContractInput } from "../../../core/hr/hr-models";
import { rateLimitApiRequest } from "./rate-limit";
import { offlineQueueMiddleware } from "./offline-queue";
import { getOfflineDurableStore } from "../../../core/database/offline-persistence";

const app = express();
const productService = new ProductService();
const security = new SecurityService();
const ragEngine = new RAGEngine();
const customerService = new CustomerProfileService();
const salesPipeline = new SalesPipeline();
const salesOrderService = process.env.DATABASE_URL
    ? new PostgresSalesOrderService(getSharedDatabase())
    : undefined;
const tradeCycleService = process.env.DATABASE_URL
    ? new PostgresTradeCycleService(getSharedDatabase())
    : undefined;
const hrRepository = process.env.DATABASE_URL
    ? new PostgresHrRepository(getSharedDatabase())
    : undefined;
const executiveDashboard = process.env.DATABASE_URL
    ? new PostgresExecutiveDashboard(getSharedDatabase())
    : undefined;
const SALES_LEAD_STAGES = new Set(["new", "qualified", "proposal", "negotiation", "won", "lost"]);
const SALES_LEAD_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
    new: ["qualified", "lost"],
    qualified: ["proposal", "negotiation", "lost"],
    proposal: ["negotiation", "won", "lost"],
    negotiation: ["won", "lost"],
    won: [],
    lost: []
};

class ApiAuditError extends Error {
    constructor(readonly code: "AUDIT_UNAVAILABLE" | "AUDIT_FINALIZATION_FAILED") {
        super(code);
    }
}

async function runAudited<T>(
    principal: AuthenticatedPrincipal,
    action: string,
    resourceType: string,
    resourceId: string,
    details: Record<string, string | number | boolean | null>,
    operation: () => Promise<T>,
    resolveResourceId: (result: T) => string = () => resourceId
): Promise<T> {
    const operationId = randomUUID();
    const append = async (outcome: AuditOutcome, resolvedResourceId: string, extra: Record<string, string | number | boolean | null> = {}) => {
        const event: AuditEvent = {
            id: randomUUID(),
            tenantId: principal.tenantId,
            actorId: principal.subject,
            action,
            resourceType,
            resourceId: resolvedResourceId,
            outcome,
            details: { operationId, ...details, ...extra },
            createdAt: new Date()
        };
        await sharedAuditStore.append(event);
    };

    try {
        await append("STARTED", resourceId);
    } catch {
        throw new ApiAuditError("AUDIT_UNAVAILABLE");
    }

    try {
        if (process.env.DATABASE_URL) {
            return await getSharedDatabase().transaction(async () => {
                const result = await operation();
                await append("SUCCEEDED", resolveResourceId(result));
                return result;
            });
        }
        const result = await operation();
        await append("SUCCEEDED", resolveResourceId(result));
        return result;
    } catch (error) {
        try {
            await append("FAILED", resourceId, { errorCode: "OPERATION_FAILED" });
        } catch {
            throw new ApiAuditError("AUDIT_FINALIZATION_FAILED");
        }
        throw error;
    }
}

function respondToAuditFailure(error: unknown, res: Response): boolean {
    if (!(error instanceof ApiAuditError)) return false;
    res.status(error.code === "AUDIT_UNAVAILABLE" ? 503 : 500).json({ success: false, error: error.code });
    return true;
}

function respondToTradeCycleError(error: unknown, res: Response): void {
    if (respondToAuditFailure(error, res)) return;
    const databaseError = error as { code?: unknown; constraint?: unknown };
    if (databaseError && databaseError.code === "23505") {
        const constraint = String(databaseError.constraint ?? "");
        const code = constraint.startsWith("suppliers_tenant_") ? "SUPPLIER_ALREADY_EXISTS" :
            constraint.includes("invoice_number") ? "INVOICE_NUMBER_ALREADY_EXISTS" : "DUPLICATE_RECORD";
        res.status(409).json({ success: false, error: code });
        return;
    }
    if (databaseError && databaseError.code === "23503") {
        res.status(409).json({ success: false, error: "RELATED_RECORD_CONFLICT" });
        return;
    }
    if (databaseError && databaseError.code === "23514") {
        res.status(400).json({ success: false, error: "DATA_CONSTRAINT_VIOLATION" });
        return;
    }
    const code = error instanceof Error ? error.message : "";
    const notFound = new Set([
        "SUPPLIER_NOT_FOUND", "PRODUCT_NOT_FOUND", "PURCHASE_ORDER_NOT_FOUND", "PURCHASE_ORDER_LINE_NOT_FOUND",
        "GOODS_RECEIPT_NOT_FOUND", "SALES_ORDER_NOT_FOUND", "INVOICE_NOT_FOUND", "SALES_INVOICE_NOT_FOUND", "RETURN_NOT_FOUND"
    ]);
    const conflict = new Set([
        "IDEMPOTENCY_KEY_REUSED", "PURCHASE_ORDER_INVALID_STATE", "PURCHASE_ORDER_NOT_RECEIVABLE",
        "RECEIPT_EXCEEDS_ORDERED_QUANTITY", "RETURN_EXCEEDS_RECEIVED_QUANTITY", "RETURN_EXCEEDS_INVOICED_QUANTITY",
        "RETURN_EXCEEDS_INVOICE_TOTAL", "PAYMENT_EXCEEDS_INVOICE_BALANCE", "RETURN_SETTLEMENT_EXCEEDS_CREDIT",
        "NO_STOCK_ADJUSTMENT_REQUIRED", "INSUFFICIENT_STOCK_FOR_PURCHASE_RETURN", "PURCHASE_RETURN_COST_EXCEEDS_INVENTORY_CARRYING_VALUE",
        "TENANT_CURRENCY_MISMATCH", "BASE_CURRENCY_LOCKED", "SUPPLIER_ALREADY_EXISTS", "INVOICE_NUMBER_ALREADY_EXISTS", "DUPLICATE_RECORD", "RELATED_RECORD_CONFLICT"
    ]);
    const knownValidation = new Set([
        "TENANT_ID_INVALID", "ACTOR_ID_INVALID", "SUPPLIER_NAME_REQUIRED", "SUPPLIER_PHONE_INVALID", "SUPPLIER_EMAIL_INVALID",
        "SUPPLIER_TAX_ID_INVALID", "SUPPLIER_ADDRESS_INVALID", "SUPPLIER_CODE_INVALID", "LIMIT_INVALID", "SUPPLIER_ID_INVALID",
        "IDEMPOTENCY_KEY_REQUIRED", "CURRENCY_CODE_INVALID", "PURCHASE_ORDER_NOTES_INVALID", "PURCHASE_ORDER_ITEMS_INVALID",
        "PRODUCT_ID_INVALID", "QUANTITY_INVALID", "UNIT_COST_INVALID", "DUPLICATE_PRODUCT_COST_MISMATCH", "UNIT_COST_REQUIRED",
        "PURCHASE_ORDER_TOTAL_OUT_OF_RANGE", "PURCHASE_ORDER_ID_INVALID", "RECEIPT_ITEMS_INVALID", "RECEIPT_ITEM_INVALID",
        "RECEIPT_TOTAL_OUT_OF_RANGE", "GOODS_RECEIPT_ID_INVALID", "INVOICE_NUMBER_INVALID", "SALES_ORDER_ID_INVALID",
        "INVOICE_ID_INVALID", "AMOUNT_INVALID", "PAYMENT_AMOUNT_INVALID", "RETURN_REASON_REQUIRED", "RETURN_ITEMS_INVALID",
        "RETURN_ITEM_INVALID", "STOCK_ADJUSTMENT_REASON_REQUIRED", "COUNTED_QUANTITY_INVALID", "STOCK_ADJUSTMENT_VALUE_OUT_OF_RANGE",
        "ACCOUNTING_JOURNAL_UNBALANCED", "STOCK_ADJUSTMENT_ID_INVALID", "PAYMENT_METHOD_INVALID",
        "NO_INVOICEABLE_RECEIPT_VALUE", "SALES_ORDER_ITEMS_MISSING", "SALES_ORDER_TOTAL_MISMATCH",
        "SALES_INVOICE_TOTAL_OUT_OF_RANGE", "COGS_OUT_OF_RANGE", "ACCOUNTING_JOURNAL_LINE_INVALID"
    ]);
    const status = notFound.has(code) ? 404 : conflict.has(code) ? 409 : knownValidation.has(code) ? 400 : 500;
    res.status(status).json({ success: false, error: status === 500 ? "TRADE_CYCLE_OPERATION_FAILED" : code });
}

app.use("/api", rateLimitApiRequest);
app.use(express.json({ limit: "100kb" }));
app.use(offlineQueueMiddleware);

const MAX_TENANT_ID_LENGTH = 128;
const MAX_INTENT_LENGTH = 128;
const MAX_MESSAGE_LENGTH = 10_000;

interface ValidAIRequest {
    tenantId: string;
    message?: string;
    intent?: string;
    data?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" &&
        value !== null &&
        !Array.isArray(value);
}

function authenticate(req: Request, res: Response): AuthenticatedPrincipal | undefined {
    const secret = process.env.JWT_SECRET;
    if (!hasValidJwtConfiguration(secret)) {
        res.status(503).json({ success: false, error: "AUTHENTICATION_NOT_CONFIGURED" });
        return undefined;
    }
    const bearerMatch = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(req.get("authorization") ?? "");
    const principal = bearerMatch ? verifyAccessToken(bearerMatch[1], secret as string) : undefined;
    if (!principal) res.status(401).json({ success: false, error: "UNAUTHENTICATED" });
    return principal;
}

async function hasRole(principal: AuthenticatedPrincipal, action: string, res: Response): Promise<boolean> {
    if (security.checkPermission(principal.roles, action)) return true;
    try {
        await sharedAuditStore.append({
            id: randomUUID(),
            tenantId: principal.tenantId,
            actorId: principal.subject,
            action: "authorization.denied",
            resourceType: "api_action",
            resourceId: action,
            outcome: "FAILED",
            details: { requestedAction: action },
            createdAt: new Date()
        });
    } catch {
        res.status(503).json({ success: false, error: "AUDIT_UNAVAILABLE" });
        return false;
    }
    res.status(403).json({ success: false, error: "FORBIDDEN_ACTION" });
    return false;
}

function routeId(req: Request): string {
    const id = req.params.id;
    return typeof id === "string" ? id : "";
}

function validateAIRequest(
    value: unknown
): { request: ValidAIRequest } | { errors: string[] } {
    if (!isRecord(value)) {
        return { errors: ["body must be a JSON object"] };
    }

    const errors: string[] = [];
    const tenantId = value.tenantId;

    if (
        typeof tenantId !== "string" ||
        tenantId.trim().length === 0 ||
        tenantId.length > MAX_TENANT_ID_LENGTH
    ) {
        errors.push(
            "tenantId must be a non-empty string of at most " +
            MAX_TENANT_ID_LENGTH +
            " characters"
        );
    }

    if (value.userId !== undefined) {
        errors.push("userId is assigned from the access token");
    }

    const optionalStrings = [
        ["intent", value.intent, MAX_INTENT_LENGTH],
        ["message", value.message, MAX_MESSAGE_LENGTH]
    ] as const;

    for (const [field, fieldValue, maxLength] of optionalStrings) {
        if (
            fieldValue !== undefined &&
            (
                typeof fieldValue !== "string" ||
                fieldValue.length > maxLength ||
                (field === "intent" && fieldValue.trim().length === 0)
            )
        ) {
            errors.push(
                field + " must be a string of at most " +
                maxLength +
                " characters"
            );
        }
    }

    if (value.data !== undefined && !isRecord(value.data)) {
        errors.push("data must be a JSON object");
    }

    if (errors.length > 0) {
        return { errors };
    }

    return {
        request: {
            tenantId: (tenantId as string).trim(),
            ...(typeof value.message === "string" && {
                message: value.message
            }),
            ...(typeof value.intent === "string" && {
                intent: value.intent.trim()
            }),
            ...(isRecord(value.data) && {
                data: value.data
            })
        }
    };
}

app.get("/health", (_req: Request, res: Response) => {
    const storage = process.env.GHALAM_STORAGE_MODE ?? (process.env.DATABASE_URL ? "postgresql" : "memory");
    const durablePersistence = storage === "postgresql" || storage === "offline-durable";
    let pendingOfflineCommands = 0;
    let syncedPendingReview = 0;
    if (storage === "offline-durable" || storage === "postgresql") {
        try {
            const offlineStore = getOfflineDurableStore();
            pendingOfflineCommands = offlineStore.countPending();
            syncedPendingReview = offlineStore.countSyncedPendingReview();
        } catch {
            // Readiness endpoint reports a durable-store failure separately.
        }
    }
    res.json({
        status: storage === "postgresql" ? "ok" : durablePersistence ? "degraded" : "degraded",
        system: "GHALAM-AI",
        version: "1.0.0",
        storage,
        durablePersistence,
        ...(storage === "offline-durable" && {
            postgresConnectivity: "unavailable_or_reconnecting",
            pendingOfflineCommands,
            syncedPendingReview,
            businessWrites: "durably_queued_not_posted",
            aiLearningPersistence: "volatile_in_memory_until_postgres_is_restored",
            syncPolicy: "sync_to_postgres_review_inbox_without_auto_execution"
        })
    });
});

app.get("/health/live", (_req: Request, res: Response) => {
    res.status(200).json({ status: "alive", system: "GHALAM-AI" });
});

app.get("/health/ready", async (_req: Request, res: Response) => {
    if (process.env.GHALAM_STORAGE_MODE === "offline-durable") {
        try {
            const offlineStore = getOfflineDurableStore();
            const healthy = offlineStore.healthCheck();
            res.status(healthy ? 200 : 503).json({
                status: healthy ? "degraded" : "not_ready",
                storage: "offline-durable",
                durablePersistence: healthy,
                pendingOfflineCommands: offlineStore.countPending(),
                syncedPendingReview: offlineStore.countSyncedPendingReview(),
                warning: "OFFLINE_COMMANDS_ARE_DURABLE_BUT_NOT_POSTED_TO_BUSINESS_LEDGERS",
                aiLearningPersistence: "volatile_in_memory_until_postgres_is_restored"
            });
        } catch {
            res.status(503).json({ status: "not_ready", error: "OFFLINE_STORAGE_UNAVAILABLE" });
        }
        return;
    }
    if (!process.env.DATABASE_URL) {
        const explicitlyAllowedProductionMemory =
            process.env.NODE_ENV === "production" &&
            process.env.DATABASE_FALLBACK === "memory" &&
            process.env.GHALAM_STORAGE_MODE === "memory";
        if (process.env.NODE_ENV === "production" && !explicitlyAllowedProductionMemory) {
            res.status(503).json({ status: "not_ready", error: "STORAGE_NOT_CONFIGURED" });
            return;
        }
        res.status(200).json({
            status: "degraded",
            storage: "memory",
            durablePersistence: false,
            warning: "VOLATILE_STORAGE_DATA_WILL_NOT_SURVIVE_RESTART"
        });
        return;
    }

    let healthy = false;
    try {
        healthy = await getSharedDatabase().isHealthy();
    } catch {
        healthy = false;
    }
    res.status(healthy ? 200 : 503).json({
        status: healthy ? "ready" : "not_ready",
        storage: "postgresql"
    });
});

app.get("/api/offline/commands", (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined
        ? 100
        : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        res.status(400).json({ success: false, error: "INVALID_LIMIT" });
        return;
    }
    try {
        const commands = getOfflineDurableStore().listForActor(
            principal.tenantId,
            principal.subject,
            principal.roles.includes("admin"),
            limit
        );
        res.json({ success: true, commands });
    } catch {
        res.status(503).json({ success: false, error: "OFFLINE_STORAGE_UNAVAILABLE" });
    }
});

app.get("/api/offline/inbox", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    if (!principal.roles.includes("admin")) {
        res.status(403).json({ success: false, error: "FORBIDDEN_ACTION" });
        return;
    }
    if (!process.env.DATABASE_URL || process.env.GHALAM_STORAGE_MODE !== "postgresql") {
        res.status(503).json({ success: false, error: "POSTGRES_STORAGE_REQUIRED" });
        return;
    }
    try {
        const rawLimit = req.query.limit;
        const limit = rawLimit === undefined
            ? 100
            : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
            res.status(400).json({ success: false, error: "INVALID_LIMIT" });
            return;
        }
        const result = await getSharedDatabase().query(
            `SELECT command_id, actor_id, actor_roles, http_method, route, idempotency_key,
                    payload, status, captured_at, received_at
             FROM offline_sync_inbox
             WHERE tenant_id = $1 AND status = 'pending_review'
             ORDER BY received_at ASC LIMIT $2`,
            [principal.tenantId, limit]
        );
        res.json({ success: true, commands: result.rows, note: "Commands are synced but not automatically executed. Review and apply them through an authorized business workflow." });
    } catch {
        res.status(503).json({ success: false, error: "OFFLINE_INBOX_READ_FAILED" });
    }
});

app.post(
    "/api/ai/process",
    async (req: Request, res: Response) => {
        const principal = authenticate(req, res);
        if (!principal) return;

        if (!req.is("application/json")) {
            res.status(415).json({
                success: false,
                error: "UNSUPPORTED_MEDIA_TYPE"
            });
            return;
        }

        const validation = validateAIRequest(req.body);

        if ("errors" in validation) {
            res.status(400).json({
                success: false,
                error: "INVALID_REQUEST",
                details: validation.errors
            });
            return;
        }

        if (validation.request.tenantId !== principal.tenantId) {
            res.status(403).json({
                success: false,
                error: "TENANT_ACCESS_DENIED"
            });
            return;
        }

        const requestId = randomUUID();
        const auditBase = {
            tenantId: principal.tenantId,
            actorId: principal.subject,
            action: "ai.process",
            resourceType: "ai_request",
            resourceId: requestId
        } as const;
        const auditDetails = {
            intent: validation.request.intent ?? "unspecified",
            messageLength: validation.request.message?.length ?? 0
        };
        try {
            await sharedAuditStore.append({
                ...auditBase,
                id: randomUUID(),
                outcome: "STARTED",
                details: auditDetails,
                createdAt: new Date()
            });
        } catch {
            res.status(503).json({ success: false, error: "AUDIT_UNAVAILABLE" });
            return;
        }

        let result: Awaited<ReturnType<typeof coreAdapter.process>>;
        try {
            const executeAndAuditSuccess = async () => {
                const processed = await coreAdapter.process({
                    ...validation.request,
                    tenantId: principal.tenantId,
                    userId: principal.subject,
                    roles: principal.roles,
                    data: {
                        ...validation.request.data,
                        customerId: principal.subject
                    }
                }, { recordLearning: false });
                await sharedAuditStore.append({
                    ...auditBase,
                    id: randomUUID(),
                    outcome: "SUCCEEDED",
                    details: auditDetails,
                    createdAt: new Date()
                });
                return processed;
            };
            result = process.env.DATABASE_URL
                ? await getSharedDatabase().transaction(executeAndAuditSuccess)
                : await executeAndAuditSuccess();

            // Capture only after the business + success-audit transaction has committed.
            // A learning-store issue must not roll back a successful customer operation.
            const resultRecord = result && typeof result === "object"
                ? result as unknown as Record<string, unknown>
                : {};
            await coreAdapter.recordApiOutcome({
                tenantId: principal.tenantId,
                userId: principal.subject,
                action: typeof resultRecord.action === "string" ? resultRecord.action : validation.request.intent ?? "GENERAL_RESPONSE",
                intent: typeof resultRecord.intent === "string" ? resultRecord.intent : validation.request.intent ?? "unknown",
                messageLength: validation.request.message?.length ?? 0,
                inputKeys: Object.keys(validation.request.data ?? {}),
                outcome: "succeeded",
                resultType: typeof result,
                resultKeys: Object.keys(resultRecord)
            });
        } catch (error) {
            await coreAdapter.recordApiOutcome({
                tenantId: principal.tenantId,
                userId: principal.subject,
                action: validation.request.intent ?? "GENERAL_RESPONSE",
                intent: validation.request.intent ?? "unknown",
                messageLength: validation.request.message?.length ?? 0,
                inputKeys: Object.keys(validation.request.data ?? {}),
                outcome: "failed",
                resultType: "error",
                resultKeys: [error instanceof Error ? error.name : "UnknownError"]
            });
            try {
                await sharedAuditStore.append({
                    ...auditBase,
                    id: randomUUID(),
                    outcome: "FAILED",
                    details: {
                        ...auditDetails,
                        errorCode: error instanceof Error && error.message === "FORBIDDEN_ACTION" ? "FORBIDDEN_ACTION" : "PROCESSING_ERROR"
                    },
                    createdAt: new Date()
                });
            } catch {
                res.status(500).json({ success: false, error: "AUDIT_FINALIZATION_FAILED" });
                return;
            }
            if (error instanceof Error && error.message === "FORBIDDEN_ACTION") {
                res.status(403).json({
                    success: false,
                    error: "FORBIDDEN_ACTION"
                });
                return;
            }
            console.error("GHALAM-AI CORE ERROR");

            res.status(500).json({
                success: false,
                error: "CORE_PROCESSING_ERROR"
            });
            return;
        }

        res.json({ success: true, result });
    }
);

app.get("/api/audit", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "AUDIT_READ", res))) return;
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined
        ? 100
        : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit)
            ? Number(rawLimit)
            : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        res.status(400).json({ success: false, error: "INVALID_AUDIT_LIMIT" });
        return;
    }
    try {
        res.json({ success: true, events: await sharedAuditStore.list(principal.tenantId, limit) });
    } catch {
        res.status(500).json({ success: false, error: "AUDIT_READ_FAILED" });
    }
});

app.get("/api/conversations", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    try {
        const messages = await coreAdapter.getConversationHistory(principal.tenantId, principal.subject);
        await sharedAuditStore.append({
            id: randomUUID(),
            tenantId: principal.tenantId,
            actorId: principal.subject,
            action: "conversation.read",
            resourceType: "conversation_history",
            resourceId: principal.subject,
            outcome: "SUCCEEDED",
            details: { messageCount: messages.length },
            createdAt: new Date()
        });
        res.json({ success: true, messages });
    } catch {
        res.status(500).json({ success: false, error: "CONVERSATION_READ_FAILED" });
    }
});

app.get("/api/products", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    try {
        res.json({ success: true, products: await productService.getProducts(principal.tenantId) });
    } catch {
        res.status(500).json({ success: false, error: "PRODUCT_READ_FAILED" });
    }
});

app.get("/api/products/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    try {
        const product = await productService.getProduct(routeId(req), principal.tenantId);
        if (!product) {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        res.json({ success: true, product });
    } catch {
        res.status(500).json({ success: false, error: "PRODUCT_READ_FAILED" });
    }
});

app.post("/api/products", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PRODUCT_CREATE", res))) return;
    if (!req.is("application/json") || !isRecord(req.body)) {
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
        return;
    }
    try {
        const { tenantId: _ignoredTenantId, ...productFields } = req.body;
        const product = productFields as unknown as Product;
        assertValidProduct(product);
        const created = await runAudited(principal, "product.create", "product", product.id, { openingStock: product.stock }, () =>
            productService.create(product, principal.tenantId, principal.subject));
        res.status(201).json({ success: true, product: created });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        const status = error instanceof Error && error.message === "PRODUCT_ID_ALREADY_EXISTS" ? 409 : 400;
        res.status(status).json({ success: false, error: status === 409 ? "PRODUCT_ID_ALREADY_EXISTS" : "INVALID_PRODUCT" });
    }
});

app.post("/api/products/:id/stock-movements", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "INVENTORY_MOVEMENT", res))) return;
    const requestKey = req.header("Idempotency-Key") ?? "";
    if (!req.is("application/json") || !isRecord(req.body) ||
        Object.keys(req.body).some(key => !["type", "quantity", "reason"].includes(key)) ||
        (req.body.type !== "receive" && req.body.type !== "issue") ||
        typeof req.body.quantity !== "number" || !Number.isSafeInteger(req.body.quantity) || req.body.quantity < 1 || req.body.quantity > 1_000_000 ||
        typeof req.body.reason !== "string" || !req.body.reason.trim() || req.body.reason.trim().length > 256 ||
        !requestKey.trim() || requestKey.length > 128) {
        res.status(400).json({ success: false, error: "INVALID_STOCK_MOVEMENT" });
        return;
    }
    const id = routeId(req);
    const type = req.body.type as "receive" | "issue";
    const quantity = req.body.quantity as number;
    try {
        const result = await runAudited(principal, `inventory.stock.${type}`, "product", id, { movementType: type, quantity }, () =>
            productService.recordStockMovement(id, principal.tenantId, principal.subject, type, quantity, req.body.reason as string, requestKey));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        const code = error instanceof Error ? error.message : "";
        const status = code === "PRODUCT_NOT_FOUND" ? 404 : code === "INSUFFICIENT_STOCK" || code === "IDEMPOTENCY_KEY_REUSED" ? 409 : 400;
        res.status(status).json({ success: false, error: code === "PRODUCT_NOT_FOUND" ? "PRODUCT_NOT_FOUND" : code === "INSUFFICIENT_STOCK" ? "INSUFFICIENT_STOCK" : code === "IDEMPOTENCY_KEY_REUSED" ? code : "INVALID_STOCK_MOVEMENT" });
    }
});

app.get("/api/products/:id/stock-movements", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "INVENTORY_MOVEMENT", res))) return;
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        res.status(400).json({ success: false, error: "INVALID_LIMIT" });
        return;
    }
    try {
        const id = routeId(req);
        const movements = await productService.getStockMovements(id, principal.tenantId, limit);
        await sharedAuditStore.append({
            id: randomUUID(), tenantId: principal.tenantId, actorId: principal.subject,
            action: "inventory.stock.history.read", resourceType: "product", resourceId: id,
            outcome: "SUCCEEDED", details: { movementCount: movements.length }, createdAt: new Date()
        });
        res.json({ success: true, movements });
    } catch (error) {
        res.status(error instanceof Error && error.message === "PRODUCT_NOT_FOUND" ? 404 : 500)
            .json({ success: false, error: error instanceof Error && error.message === "PRODUCT_NOT_FOUND" ? "PRODUCT_NOT_FOUND" : "STOCK_MOVEMENTS_READ_FAILED" });
    }
});

app.put("/api/products/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PRODUCT_UPDATE", res))) return;
    if (!req.is("application/json") || !isRecord(req.body)) {
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
        return;
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "stock")) {
        res.status(400).json({ success: false, error: "USE_STOCK_MOVEMENT_ENDPOINT" });
        return;
    }
    try {
        const id = routeId(req);
        const existing = await productService.getProduct(id, principal.tenantId);
        if (!existing) {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        const { tenantId: _ignoredTenantId, ...productFields } = req.body;
        const updated = await runAudited(principal, "product.update", "product", id, {}, () =>
            productService.updateProduct(id, productFields as Partial<Product>, principal.tenantId));
        res.json({ success: true, product: updated });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
    }
});

app.delete("/api/products/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PRODUCT_DELETE", res))) return;
    try {
        const id = routeId(req);
        const existing = await productService.getProduct(id, principal.tenantId);
        if (!existing) {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        const deleted = await runAudited(principal, "product.delete", "product", id, {}, async () => {
            const result = await productService.deleteProduct(id, principal.tenantId);
            if (!result) throw new Error("PRODUCT_NOT_FOUND");
            return result;
        });
        if (!deleted) {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        res.status(204).end();
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        if (error instanceof Error && error.message === "PRODUCT_HAS_STOCK_HISTORY") {
            res.status(409).json({ success: false, error: "PRODUCT_HAS_STOCK_HISTORY" });
            return;
        }
        if (error instanceof Error && error.message === "PRODUCT_NOT_FOUND") {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        res.status(500).json({ success: false, error: "PRODUCT_DELETE_FAILED" });
    }
});

app.get("/api/approvals", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "APPROVAL_LIST", res))) return;
    try {
        res.json({ success: true, approvals: await sharedApprovalService.list(principal.tenantId) });
    } catch {
        res.status(500).json({ success: false, error: "APPROVAL_READ_FAILED" });
    }
});

app.post("/api/approvals/:id/approve", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "APPROVAL_APPROVE", res))) return;
    try {
        const id = routeId(req);
        const approval = await runAudited(principal, "approval.approve", "approval", id, {}, async () => {
            const result = await sharedApprovalService.approve(principal.tenantId, id, principal.subject);
            if (!result) throw new Error("APPROVAL_NOT_FOUND");
            return result;
        });
        if (!approval) {
            res.status(404).json({ success: false, error: "APPROVAL_NOT_FOUND" });
            return;
        }
        res.json({ success: true, approval });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        if (error instanceof Error && error.message === "APPROVAL_NOT_FOUND") {
            res.status(404).json({ success: false, error: "APPROVAL_NOT_FOUND" });
            return;
        }
        if (error instanceof Error && error.message === "APPROVAL_ALREADY_APPROVED") {
            res.status(409).json({ success: false, error: "APPROVAL_ALREADY_APPROVED" });
            return;
        }
        res.status(500).json({ success: false, error: "APPROVAL_UPDATE_FAILED" });
    }
});

app.post("/api/rag/query", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal) return;
    if (!req.is("application/json") || !isRecord(req.body) || typeof req.body.query !== "string" || req.body.query.length > MAX_MESSAGE_LENGTH) {
        res.status(400).json({ success: false, error: "INVALID_RAG_QUERY" });
        return;
    }
    try {
        res.json({ success: true, result: await ragEngine.ask(principal.tenantId, req.body.query) });
    } catch {
        res.status(500).json({ success: false, error: "RAG_QUERY_FAILED" });
    }
});

app.post("/api/rag/knowledge", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "RAG_WRITE", res))) return;
    if (!req.is("application/json") || !isRecord(req.body) || typeof req.body.id !== "string" || typeof req.body.text !== "string") {
        res.status(400).json({ success: false, error: "INVALID_KNOWLEDGE" });
        return;
    }
    try {
        const document = await runAudited(principal, "knowledge.create", "knowledge", req.body.id, {}, () =>
            ragEngine.addKnowledge(principal.tenantId, req.body.id, req.body.text));
        res.status(201).json({ success: true, document });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        const duplicate = error instanceof Error && error.message === "VECTOR_DOCUMENT_ID_ALREADY_EXISTS";
        res.status(duplicate ? 409 : 400).json({ success: false, error: duplicate ? "KNOWLEDGE_ID_ALREADY_EXISTS" : "INVALID_KNOWLEDGE" });
    }
});

app.get("/api/customers", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "CUSTOMER_READ", res))) return;
    try {
        res.json({ success: true, customers: await customerService.listProfiles(principal.tenantId) });
    } catch {
        res.status(500).json({ success: false, error: "CUSTOMER_READ_FAILED" });
    }
});

app.get("/api/customers/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "CUSTOMER_READ", res))) return;
    try {
        const customer = await customerService.getProfile(principal.tenantId, routeId(req));
        if (!customer) {
            res.status(404).json({ success: false, error: "CUSTOMER_NOT_FOUND" });
            return;
        }
        res.json({ success: true, customer });
    } catch {
        res.status(500).json({ success: false, error: "CUSTOMER_READ_FAILED" });
    }
});

app.post("/api/customers", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "CUSTOMER_CREATE", res))) return;
    if (!req.is("application/json") || !isRecord(req.body) || Object.keys(req.body).some(key => !["name", "phone", "email"].includes(key))) {
        res.status(400).json({ success: false, error: "INVALID_CUSTOMER" });
        return;
    }
    try {
        const customer = await runAudited(principal, "customer.create", "customer", "pending", {}, () => customerService.createProfile(principal.tenantId, {
            name: req.body.name as string,
            ...(req.body.phone !== undefined && { phone: req.body.phone as string }),
            ...(req.body.email !== undefined && { email: req.body.email as string })
        }), result => result.id);
        res.status(201).json({ success: true, customer });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        res.status(400).json({ success: false, error: "INVALID_CUSTOMER" });
    }
});

app.get("/api/sales/leads", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_LEAD_READ", res))) return;
    try {
        const leads = await salesPipeline.list(principal.tenantId);
        res.json({ success: true, leads });
    } catch {
        res.status(500).json({ success: false, error: "SALES_LEAD_READ_FAILED" });
    }
});

app.post("/api/sales/leads", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_LEAD_CREATE", res))) return;
    if (
        !req.is("application/json") ||
        !isRecord(req.body) ||
        Object.keys(req.body).some(key => !["customerId", "value"].includes(key)) ||
        typeof req.body.customerId !== "string" ||
        !req.body.customerId.trim() ||
        req.body.customerId.length > 128 ||
        typeof req.body.value !== "number" ||
        !Number.isFinite(req.body.value) ||
        req.body.value < 0 ||
        req.body.value > 1_000_000_000_000_000
    ) {
        res.status(400).json({ success: false, error: "INVALID_SALES_LEAD" });
        return;
    }

    try {
        const customer = await customerService.getProfile(principal.tenantId, req.body.customerId.trim());
        if (!customer) {
            res.status(404).json({ success: false, error: "CUSTOMER_NOT_FOUND" });
            return;
        }
        const lead = await runAudited(
            principal,
            "sales.lead.create",
            "sales_lead",
            "pending",
            { stage: "new", value: req.body.value },
            async (): Promise<SalesLead> => salesPipeline.create({
                tenantId: principal.tenantId,
                id: randomUUID(),
                customerId: customer.id,
                stage: "new",
                value: req.body.value as number,
                createdAt: new Date()
            }),
            result => result.id
        );
        res.status(201).json({ success: true, lead });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        const duplicate = error instanceof Error && error.message === "SALES_LEAD_ID_ALREADY_EXISTS";
        res.status(duplicate ? 409 : 400).json({ success: false, error: duplicate ? "SALES_LEAD_ALREADY_EXISTS" : "SALES_LEAD_CREATE_FAILED" });
    }
});

app.patch("/api/sales/leads/:id/stage", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_LEAD_UPDATE", res))) return;
    if (
        !req.is("application/json") ||
        !isRecord(req.body) ||
        Object.keys(req.body).length !== 1 ||
        Object.keys(req.body)[0] !== "stage" ||
        typeof req.body.stage !== "string" ||
        !SALES_LEAD_STAGES.has(req.body.stage)
    ) {
        res.status(400).json({ success: false, error: "INVALID_SALES_LEAD_STAGE" });
        return;
    }

    const id = routeId(req);
    try {
        const current = await salesPipeline.find(id, principal.tenantId);
        if (!current) {
            res.status(404).json({ success: false, error: "SALES_LEAD_NOT_FOUND" });
            return;
        }
        const nextStage = req.body.stage;
        if (!SALES_LEAD_TRANSITIONS[current.stage]?.includes(nextStage)) {
            res.status(409).json({ success: false, error: "INVALID_SALES_LEAD_TRANSITION", currentStage: current.stage, requestedStage: nextStage });
            return;
        }
        const lead = await runAudited(
            principal,
            "sales.lead.stage.update",
            "sales_lead",
            id,
            { fromStage: current.stage, toStage: nextStage },
            async () => {
                const updated = await salesPipeline.move(id, nextStage, principal.tenantId, current.stage);
                if (!updated) throw new Error("SALES_LEAD_NOT_FOUND");
                return updated;
            }
        );
        res.json({ success: true, lead });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        if (error instanceof Error && error.message === "SALES_LEAD_NOT_FOUND") {
            res.status(404).json({ success: false, error: "SALES_LEAD_NOT_FOUND" });
            return;
        }
        if (error instanceof Error && error.message === "SALES_LEAD_STAGE_CONFLICT") {
            res.status(409).json({ success: false, error: "SALES_LEAD_STAGE_CONFLICT" });
            return;
        }
        res.status(500).json({ success: false, error: "SALES_LEAD_UPDATE_FAILED" });
    }
});

app.get("/api/sales/orders", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_ORDER_READ", res))) return;
    if (!salesOrderService) {
        res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" });
        return;
    }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined
        ? 100
        : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit)
            ? Number(rawLimit)
            : Number.NaN;
    const customerId = req.query.customerId;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 ||
        (customerId !== undefined && (typeof customerId !== "string" || !customerId.trim() || customerId.length > 128))) {
        res.status(400).json({ success: false, error: "INVALID_SALES_ORDER_QUERY" });
        return;
    }
    try {
        const orders = await salesOrderService.list(principal.tenantId, limit, typeof customerId === "string" ? customerId : undefined);
        res.json({ success: true, orders });
    } catch {
        res.status(500).json({ success: false, error: "SALES_ORDER_READ_FAILED" });
    }
});

app.get("/api/sales/orders/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_ORDER_READ", res))) return;
    if (!salesOrderService) {
        res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" });
        return;
    }
    try {
        const order = await salesOrderService.find(principal.tenantId, routeId(req));
        if (!order) {
            res.status(404).json({ success: false, error: "SALES_ORDER_NOT_FOUND" });
            return;
        }
        res.json({ success: true, order });
    } catch {
        res.status(500).json({ success: false, error: "SALES_ORDER_READ_FAILED" });
    }
});

app.post("/api/sales/orders", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_ORDER_CREATE", res))) return;
    if (!salesOrderService) {
        res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" });
        return;
    }

    const requestKey = req.header("Idempotency-Key") ?? "";
    const body = req.body as unknown;
    if (!req.is("application/json") || !isRecord(body)) {
        res.status(400).json({ success: false, error: "INVALID_SALES_ORDER" });
        return;
    }

    const customerId = body.customerId;
    const leadId = body.leadId;
    const rawItems = body.items;
    const validItems = Array.isArray(rawItems) && rawItems.length >= 1 && rawItems.length <= 100 && rawItems.every((item: unknown) =>
        isRecord(item) &&
        Object.keys(item).every(key => key === "productId" || key === "quantity") &&
        typeof item.productId === "string" && item.productId.trim().length > 0 && item.productId.length <= 128 &&
        typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 1_000_000
    );

    if (Object.keys(body).some(key => !["customerId", "leadId", "items", "currencyCode"].includes(key)) ||
        (body.currencyCode !== undefined && (typeof body.currencyCode !== "string" || !/^[A-Za-z]{3,12}$/.test(body.currencyCode))) ||
        typeof customerId !== "string" || !customerId.trim() || customerId.length > 128 ||
        (leadId !== undefined && (typeof leadId !== "string" || !leadId.trim() || leadId.length > 128)) ||
        !validItems || !requestKey.trim() || requestKey.length > 128) {
        res.status(400).json({ success: false, error: "INVALID_SALES_ORDER" });
        return;
    }

    const normalizedCustomerId = customerId.trim();
    const normalizedLeadId = typeof leadId === "string" ? leadId.trim() : undefined;
    const normalizedItems = rawItems as Array<{ productId: string; quantity: number }>;

    try {
        const result = await runAudited(
            principal,
            "sales.order.create",
            "sales_order",
            "pending",
            { customerId: normalizedCustomerId, lineCount: normalizedItems.length },
            () => salesOrderService.create({
                tenantId: principal.tenantId,
                customerId: normalizedCustomerId,
                ...(normalizedLeadId && { leadId: normalizedLeadId }),
                actorId: principal.subject,
                requestKey,
                ...(typeof body.currencyCode === "string" && { currencyCode: body.currencyCode }),
                items: normalizedItems
            }),
            value => value.order.id
        );
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) {
        if (respondToAuditFailure(error, res)) return;
        const code = error instanceof Error ? error.message : "";
        const status = code === "CUSTOMER_NOT_FOUND" || code === "PRODUCT_NOT_FOUND" || code === "SALES_LEAD_NOT_FOUND"
            ? 404
            : code === "INSUFFICIENT_STOCK" || code === "IDEMPOTENCY_KEY_REUSED" || code === "SALES_LEAD_CUSTOMER_MISMATCH" || code === "SALES_LEAD_NOT_READY_FOR_ORDER" || code === "SALES_LEAD_STAGE_CONFLICT" || code === "TENANT_CURRENCY_MISMATCH"
                ? 409
                : 400;
        const allowed = new Set([
            "CUSTOMER_NOT_FOUND", "PRODUCT_NOT_FOUND", "SALES_LEAD_NOT_FOUND", "INSUFFICIENT_STOCK",
            "IDEMPOTENCY_KEY_REUSED", "SALES_LEAD_CUSTOMER_MISMATCH", "SALES_LEAD_NOT_READY_FOR_ORDER", "SALES_LEAD_STAGE_CONFLICT", "TENANT_CURRENCY_MISMATCH"
        ]);
        res.status(status).json({ success: false, error: allowed.has(code) ? code : "SALES_ORDER_CREATE_FAILED" });
    }
});


// Supplier, procurement, invoicing, payment, returns and accounting APIs.
// These endpoints require persistent PostgreSQL storage; no in-memory accounting fallback is provided.
app.get("/api/suppliers", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SUPPLIER_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const rawLimit = req.query.limit;
        const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
        res.json({ success: true, suppliers: await tradeCycleService.listSuppliers(principal.tenantId, limit) });
    } catch { res.status(500).json({ success: false, error: "SUPPLIER_READ_FAILED" }); }
});

app.post("/api/suppliers", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SUPPLIER_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const allowed = new Set(["name", "phone", "email", "taxId", "address", "externalCode"]);
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !allowed.has(key)) ||
        typeof body.name !== "string" || !body.name.trim() ||
        ["phone", "email", "taxId", "address", "externalCode"].some(key => body[key] !== undefined && typeof body[key] !== "string")) {
        res.status(400).json({ success: false, error: "INVALID_SUPPLIER" }); return;
    }
    try {
        const supplier = await runAudited(principal, "supplier.create", "supplier", "pending", { nameLength: body.name.length }, () => tradeCycleService.createSupplier(
            { tenantId: principal.tenantId, actorId: principal.subject },
            { name: body.name as string, ...(typeof body.phone === "string" && { phone: body.phone }), ...(typeof body.email === "string" && { email: body.email }), ...(typeof body.taxId === "string" && { taxId: body.taxId }), ...(typeof body.address === "string" && { address: body.address }), ...(typeof body.externalCode === "string" && { externalCode: body.externalCode }) }
        ), value => String(value.id));
        res.status(201).json({ success: true, supplier });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.get("/api/purchases/orders", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_ORDER_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
    try { res.json({ success: true, purchaseOrders: await tradeCycleService.listPurchaseOrders(principal.tenantId, limit) }); }
    catch { res.status(500).json({ success: false, error: "PURCHASE_ORDER_READ_FAILED" }); }
});

app.get("/api/purchases/receipts", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_RECEIPT_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
    try { res.json({ success: true, receipts: await tradeCycleService.listGoodsReceipts(principal.tenantId, limit) }); }
    catch { res.status(500).json({ success: false, error: "GOODS_RECEIPT_READ_FAILED" }); }
});

app.get("/api/returns", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "RETURN_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    const returnType = req.query.type;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || (returnType !== undefined && returnType !== "sales" && returnType !== "purchase")) {
        res.status(400).json({ success: false, error: "INVALID_RETURN_QUERY" }); return;
    }
    try { res.json({ success: true, returns: await tradeCycleService.listReturns(principal.tenantId, limit, returnType as "sales" | "purchase" | undefined) }); }
    catch { res.status(500).json({ success: false, error: "RETURN_READ_FAILED" }); }
});

app.post("/api/purchases/orders", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_ORDER_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    const validItems = isRecord(body) && Array.isArray(body.items) && body.items.length >= 1 && body.items.length <= 100 && body.items.every((item: unknown) =>
        isRecord(item) && Object.keys(item).every(key => ["productId", "quantity", "unitCost"].includes(key)) &&
        typeof item.productId === "string" && typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity > 0 &&
        typeof item.unitCost === "number" && Number.isFinite(item.unitCost) && item.unitCost >= 0);
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["supplierId", "currencyCode", "notes", "items"].includes(key)) ||
        typeof body.supplierId !== "string" || typeof body.currencyCode !== "string" ||
        (body.notes !== undefined && typeof body.notes !== "string") || !validItems || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_PURCHASE_ORDER" }); return;
    }
    try {
        const result = await runAudited(principal, "purchase.order.create", "purchase_order", "pending", { supplierId: body.supplierId, lineCount: (body.items as unknown[]).length }, () => tradeCycleService.createPurchaseOrder(
            { tenantId: principal.tenantId, actorId: principal.subject },
            { supplierId: body.supplierId as string, currencyCode: body.currencyCode as string, requestKey, ...(typeof body.notes === "string" && { notes: body.notes }), items: body.items as Array<{ productId: string; quantity: number; unitCost: number }> }
        ), value => String(value.purchaseOrder.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/purchases/orders/:id/confirm", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_ORDER_CONFIRM", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const purchaseOrder = await runAudited(principal, "purchase.order.confirm", "purchase_order", routeId(req), {}, () => tradeCycleService.confirmPurchaseOrder({ tenantId: principal.tenantId, actorId: principal.subject }, routeId(req)));
        res.json({ success: true, purchaseOrder });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/purchases/orders/:id/receipts", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_RECEIVE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    const validItems = isRecord(body) && Array.isArray(body.items) && body.items.length >= 1 && body.items.length <= 100 && body.items.every((item: unknown) =>
        isRecord(item) && Object.keys(item).every(key => ["purchaseOrderLine", "quantity"].includes(key)) &&
        typeof item.purchaseOrderLine === "number" && Number.isSafeInteger(item.purchaseOrderLine) && item.purchaseOrderLine > 0 &&
        typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity > 0);
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => key !== "items") || !validItems || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_GOODS_RECEIPT" }); return;
    }
    try {
        const result = await runAudited(principal, "purchase.goods_receipt.post", "purchase_order", routeId(req), { lineCount: (body.items as unknown[]).length }, () => tradeCycleService.receivePurchaseOrder(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), requestKey, body.items as Array<{ purchaseOrderLine: number; quantity: number }>
        ), value => String(value.receipt.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/purchases/receipts/:id/invoice", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_INVOICE_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    if (body !== undefined && (!isRecord(body) || Object.keys(body).some(key => key !== "invoiceNumber") || (body.invoiceNumber !== undefined && typeof body.invoiceNumber !== "string"))) {
        res.status(400).json({ success: false, error: "INVALID_INVOICE_REQUEST" }); return;
    }
    try {
        const result = await runAudited(principal, "purchase.invoice.issue", "goods_receipt", routeId(req), {}, () => tradeCycleService.createPurchaseInvoice(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), isRecord(body) && typeof body.invoiceNumber === "string" ? body.invoiceNumber : undefined
        ), value => String(value.invoice.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/sales/orders/:id/invoice", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_INVOICE_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => key !== "invoiceNumber") ||
        (body.invoiceNumber !== undefined && typeof body.invoiceNumber !== "string")) {
        res.status(400).json({ success: false, error: "INVALID_INVOICE_REQUEST" }); return;
    }
    try {
        const result = await runAudited(principal, "sales.invoice.issue", "sales_order", routeId(req), {}, () => tradeCycleService.createSalesInvoice(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), typeof body.invoiceNumber === "string" ? body.invoiceNumber : undefined
        ), value => String(value.invoice.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/invoices/:id/payments", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "INVOICE_PAYMENT", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["amount", "method"].includes(key)) ||
        typeof body.amount !== "number" || !Number.isFinite(body.amount) || body.amount <= 0 || !["cash", "bank"].includes(String(body.method)) || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_INVOICE_PAYMENT" }); return;
    }
    try {
        const result = await runAudited(principal, "invoice.payment.post", "invoice", routeId(req), { amount: body.amount, method: body.method as string }, () => tradeCycleService.payInvoice(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), body.amount as number, body.method as "cash" | "bank", requestKey
        ), value => String(value.payment.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/sales/invoices/:id/returns", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "SALES_RETURN_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    const validItems = isRecord(body) && Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 100 && body.items.every((item: unknown) =>
        isRecord(item) && Object.keys(item).every(key => ["sourceLine", "quantity"].includes(key)) &&
        typeof item.sourceLine === "number" && Number.isSafeInteger(item.sourceLine) && item.sourceLine > 0 &&
        typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity > 0);
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["items", "reason"].includes(key)) || !validItems || typeof body.reason !== "string" || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_SALES_RETURN" }); return;
    }
    try {
        const result = await runAudited(principal, "sales.return.post", "invoice", routeId(req), { lineCount: (body.items as unknown[]).length }, () => tradeCycleService.createSalesReturn(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), requestKey, body.items as Array<{ sourceLine: number; quantity: number }>, body.reason as string
        ), value => String(value.returnDocument.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/purchases/receipts/:id/returns", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "PURCHASE_RETURN_CREATE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    const validItems = isRecord(body) && Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 100 && body.items.every((item: unknown) =>
        isRecord(item) && Object.keys(item).every(key => ["sourceLine", "quantity"].includes(key)) &&
        typeof item.sourceLine === "number" && Number.isSafeInteger(item.sourceLine) && item.sourceLine > 0 &&
        typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity > 0);
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["items", "reason"].includes(key)) || !validItems || typeof body.reason !== "string" || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_PURCHASE_RETURN" }); return;
    }
    try {
        const result = await runAudited(principal, "purchase.return.post", "goods_receipt", routeId(req), { lineCount: (body.items as unknown[]).length }, () => tradeCycleService.createPurchaseReturn(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), requestKey, body.items as Array<{ sourceLine: number; quantity: number }>, body.reason as string
        ), value => String(value.returnDocument.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/returns/:id/settlements", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "RETURN_SETTLEMENT", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["amount", "method"].includes(key)) ||
        typeof body.amount !== "number" || !Number.isFinite(body.amount) || body.amount <= 0 || !["cash", "bank"].includes(String(body.method)) || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_RETURN_SETTLEMENT" }); return;
    }
    try {
        const result = await runAudited(principal, "return.settlement.post", "return", routeId(req), { amount: body.amount, method: body.method as string }, () => tradeCycleService.settleReturn(
            { tenantId: principal.tenantId, actorId: principal.subject }, routeId(req), body.amount as number, body.method as "cash" | "bank", requestKey
        ), value => String(value.payment.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.post("/api/inventory/adjustments", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "INVENTORY_ADJUSTMENT", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    const requestKey = req.header("Idempotency-Key") ?? "";
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => !["productId", "countedQuantity", "reason"].includes(key)) ||
        typeof body.productId !== "string" || typeof body.countedQuantity !== "number" || !Number.isSafeInteger(body.countedQuantity) || body.countedQuantity < 0 || typeof body.reason !== "string" || !requestKey.trim()) {
        res.status(400).json({ success: false, error: "INVALID_STOCK_ADJUSTMENT" }); return;
    }
    try {
        const result = await runAudited(principal, "inventory.adjustment.post", "product", body.productId, { countedQuantity: body.countedQuantity }, () => tradeCycleService.adjustStock(
            { tenantId: principal.tenantId, actorId: principal.subject }, { productId: body.productId as string, countedQuantity: body.countedQuantity as number, reason: body.reason as string, requestKey }
        ), value => String(value.adjustment.id));
        res.status(result.replayed ? 200 : 201).json({ success: true, ...result });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.get("/api/accounting/settings", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "ACCOUNTING_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        res.json({ success: true, settings: await tradeCycleService.getAccountingSettings(principal.tenantId) });
    } catch { res.status(500).json({ success: false, error: "ACCOUNTING_SETTINGS_READ_FAILED" }); }
});

app.put("/api/accounting/settings/currency", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "ACCOUNTING_CURRENCY_CONFIGURE", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body as unknown;
    if (!req.is("application/json") || !isRecord(body) || Object.keys(body).some(key => key !== "baseCurrencyCode") || typeof body.baseCurrencyCode !== "string" || !/^[A-Za-z]{3,12}$/.test(body.baseCurrencyCode)) {
        res.status(400).json({ success: false, error: "INVALID_BASE_CURRENCY" }); return;
    }
    try {
        const settings = await runAudited(principal, "accounting.currency.configure", "accounting_settings", principal.tenantId, { baseCurrencyCode: body.baseCurrencyCode.toUpperCase() }, () => tradeCycleService.configureBaseCurrency(
            { tenantId: principal.tenantId, actorId: principal.subject }, body.baseCurrencyCode as string
        ));
        res.json({ success: true, settings });
    } catch (error) { respondToTradeCycleError(error, res); }
});

app.get("/api/invoices", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "ACCOUNTING_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const rawLimit = req.query.limit;
        const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
        res.json({ success: true, invoices: await tradeCycleService.listInvoices(principal.tenantId, limit) });
    } catch { res.status(500).json({ success: false, error: "INVOICE_READ_FAILED" }); }
});

app.get("/api/accounting/trial-balance", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "ACCOUNTING_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const accounts = await tradeCycleService.getTrialBalance(principal.tenantId);
        const totalDebit = accounts.reduce((sum, account) => sum + Number(account.totalDebit), 0);
        const totalCredit = accounts.reduce((sum, account) => sum + Number(account.totalCredit), 0);
        res.json({ success: true, accounts, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.005 });
    } catch { res.status(500).json({ success: false, error: "TRIAL_BALANCE_READ_FAILED" }); }
});

app.get("/api/accounting/journal", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "ACCOUNTING_READ", res))) return;
    if (!tradeCycleService) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const rawLimit = req.query.limit;
        const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
        res.json({ success: true, entries: await tradeCycleService.listJournalEntries(principal.tenantId, limit) });
    } catch (error) {
        console.error("[ACCOUNTING_JOURNAL_READ_FAILED]", error instanceof Error ? error.message : "UNKNOWN_ERROR");
        res.status(500).json({ success: false, error: "ACCOUNTING_JOURNAL_READ_FAILED" });
    }
});


app.get("/api/dashboard/executive", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "DASHBOARD_READ", res))) return;
    if (!executiveDashboard) {
        res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" });
        return;
    }
    const from = req.query.from;
    const to = req.query.to;
    if ((from !== undefined && typeof from !== "string") || (to !== undefined && typeof to !== "string")) {
        res.status(400).json({ success: false, error: "DASHBOARD_DATE_RANGE_INVALID" });
        return;
    }
    try {
        const dashboard = await runAudited(
            principal,
            "dashboard.executive.read",
            "executive_dashboard",
            principal.tenantId,
            { from: typeof from === "string" ? from : null, to: typeof to === "string" ? to : null },
            () => executiveDashboard.get(principal.tenantId, {
                ...(typeof from === "string" && { from }),
                ...(typeof to === "string" && { to })
            })
        );
        res.json({ success: true, dashboard });
    } catch (error) {
        const code = error instanceof Error ? error.message : "";
        const invalid = new Set([
            "TENANT_ID_INVALID",
            "DASHBOARD_FROM_DATE_INVALID",
            "DASHBOARD_TO_DATE_INVALID",
            "DASHBOARD_DATE_RANGE_INVALID",
            "DASHBOARD_DATE_RANGE_TOO_LARGE"
        ]);
        res.status(invalid.has(code) ? 400 : 500).json({
            success: false,
            error: invalid.has(code) ? code : "EXECUTIVE_DASHBOARD_READ_FAILED"
        });
    }
});


function respondToHrError(error: unknown, res: Response): void {
    if (respondToAuditFailure(error, res)) return;
    const code = error instanceof Error ? error.message : "";
    const conflicts = new Set([
        "HR_EMPLOYEE_NUMBER_ALREADY_EXISTS",
        "HR_CONTRACT_NUMBER_ALREADY_EXISTS",
        "HR_EMPLOYEE_EMAIL_ALREADY_EXISTS",
        "HR_ACTIVE_CONTRACT_EXISTS",
        "HR_CONTRACT_DATE_OVERLAP",
        "HR_CONTRACT_NOT_DRAFT",
        "HR_CONTRACT_NOT_ACTIVE",
        "HR_EMPLOYEE_TERMINATED"
    ]);
    const notFound = new Set(["HR_EMPLOYEE_NOT_FOUND", "HR_CONTRACT_NOT_FOUND"]);
    const validation = code.startsWith("HR_") || code === "TENANT_ID_INVALID" || code === "ACTOR_ID_INVALID";
    const status = conflicts.has(code) ? 409 : notFound.has(code) ? 404 : validation ? 400 : 500;
    res.status(status).json({
        success: false,
        error: /^[A-Z0-9_]{3,96}$/.test(code) ? code : "HR_OPERATION_FAILED"
    });
}

function validHrBody(value: unknown, allowed: readonly string[], required: readonly string[]): value is Record<string, unknown> {
    if (!isRecord(value)) return false;
    const keys = Object.keys(value);
    return keys.every(key => allowed.includes(key)) && required.every(key => typeof value[key] === "string" && String(value[key]).trim().length > 0);
}

app.get("/api/hr/employees", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_EMPLOYEE_READ", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : typeof rawLimit === "string" && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) { res.status(400).json({ success: false, error: "INVALID_LIMIT" }); return; }
    try {
        res.json({ success: true, employees: await hrRepository.listEmployees(principal.tenantId, limit) });
    } catch (error) { respondToHrError(error, res); }
});

app.get("/api/hr/employees/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_EMPLOYEE_READ", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const employee = await hrRepository.findEmployee(principal.tenantId, routeId(req));
        if (!employee) { res.status(404).json({ success: false, error: "HR_EMPLOYEE_NOT_FOUND" }); return; }
        res.json({ success: true, employee });
    } catch (error) { respondToHrError(error, res); }
});

app.post("/api/hr/employees", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_EMPLOYEE_CREATE", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const fields = ["employeeNumber", "firstName", "lastName", "workEmail", "phone", "department", "jobTitle", "hireDate"] as const;
    if (!req.is("application/json") || !validHrBody(req.body, fields, ["employeeNumber", "firstName", "lastName", "hireDate"])) {
        res.status(400).json({ success: false, error: "INVALID_HR_EMPLOYEE" }); return;
    }
    try {
        const employee = await runAudited(principal, "hr.employee.create", "hr_employee", "pending", {}, () =>
            hrRepository.createEmployee(principal.tenantId, principal.subject, req.body as unknown as HrEmployeeInput),
            value => value.id);
        res.status(201).json({ success: true, employee });
    } catch (error) { respondToHrError(error, res); }
});

app.put("/api/hr/employees/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_EMPLOYEE_UPDATE", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const fields = ["employeeNumber", "firstName", "lastName", "workEmail", "phone", "department", "jobTitle", "hireDate"] as const;
    if (!req.is("application/json") || !validHrBody(req.body, fields, ["employeeNumber", "firstName", "lastName", "hireDate"])) {
        res.status(400).json({ success: false, error: "INVALID_HR_EMPLOYEE" }); return;
    }
    try {
        const employee = await runAudited(principal, "hr.employee.update", "hr_employee", routeId(req), {}, async () => {
            const updated = await hrRepository.updateEmployee(principal.tenantId, principal.subject, routeId(req), req.body as unknown as HrEmployeeInput);
            if (!updated) throw new Error("HR_EMPLOYEE_NOT_FOUND");
            return updated;
        });
        res.json({ success: true, employee });
    } catch (error) { respondToHrError(error, res); }
});

app.patch("/api/hr/employees/:id/status", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_EMPLOYEE_STATUS_UPDATE", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    if (!req.is("application/json") || !isRecord(req.body) || Object.keys(req.body).length !== 1 ||
        !["active", "inactive", "terminated"].includes(String(req.body.status))) {
        res.status(400).json({ success: false, error: "INVALID_HR_EMPLOYEE_STATUS" }); return;
    }
    try {
        const employee = await runAudited(principal, "hr.employee.status.update", "hr_employee", routeId(req), { status: String(req.body.status) }, async () => {
            const updated = await hrRepository.setEmployeeStatus(principal.tenantId, principal.subject, routeId(req), req.body.status as "active" | "inactive" | "terminated");
            if (!updated) throw new Error("HR_EMPLOYEE_NOT_FOUND");
            return updated;
        });
        res.json({ success: true, employee });
    } catch (error) { respondToHrError(error, res); }
});

app.get("/api/hr/employees/:id/contracts", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_READ", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        res.json({ success: true, contracts: await hrRepository.listContracts(principal.tenantId, routeId(req)) });
    } catch (error) { respondToHrError(error, res); }
});

app.post("/api/hr/contracts", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_CREATE", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const fields = ["employeeId", "contractNumber", "countryCode", "workLocationCode", "legalEmployer", "employmentType", "startDate", "endDate", "baseSalaryMinor", "currencyCode", "currencyExponent", "payFrequency"] as const;
    if (!req.is("application/json") || !isRecord(req.body) || Object.keys(req.body).some(key => !fields.includes(key as typeof fields[number])) ||
        !["employeeId", "contractNumber", "countryCode", "workLocationCode", "legalEmployer", "employmentType", "startDate", "currencyCode", "payFrequency"].every(key => typeof req.body[key] === "string") ||
        typeof req.body.baseSalaryMinor !== "number" || typeof req.body.currencyExponent !== "number") {
        res.status(400).json({ success: false, error: "INVALID_HR_CONTRACT" }); return;
    }
    try {
        const contract = await runAudited(principal, "hr.contract.create", "hr_contract", "pending", {}, () =>
            hrRepository.createContract(principal.tenantId, principal.subject, req.body as unknown as HrEmploymentContractInput),
            value => value.id);
        res.status(201).json({ success: true, contract });
    } catch (error) { respondToHrError(error, res); }
});

app.get("/api/hr/contracts/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_READ", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const contract = await hrRepository.findContract(principal.tenantId, routeId(req));
        if (!contract) { res.status(404).json({ success: false, error: "HR_CONTRACT_NOT_FOUND" }); return; }
        res.json({ success: true, contract });
    } catch (error) { respondToHrError(error, res); }
});

app.post("/api/hr/contracts/:id/activate", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_ACTIVATE", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const contract = await runAudited(principal, "hr.contract.activate", "hr_contract", routeId(req), {}, async () => {
            const updated = await hrRepository.activateContract(principal.tenantId, principal.subject, routeId(req));
            if (!updated) throw new Error("HR_CONTRACT_NOT_FOUND");
            return updated;
        });
        res.json({ success: true, contract });
    } catch (error) { respondToHrError(error, res); }
});

app.post("/api/hr/contracts/:id/end", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_END", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    const body = req.body;
    if (body !== undefined && (!isRecord(body) || Object.keys(body).some(key => key !== "endDate") || (body.endDate !== undefined && typeof body.endDate !== "string"))) {
        res.status(400).json({ success: false, error: "INVALID_HR_CONTRACT_END" }); return;
    }
    try {
        const contract = await runAudited(principal, "hr.contract.end", "hr_contract", routeId(req), {}, async () => {
            const updated = await hrRepository.endContract(principal.tenantId, principal.subject, routeId(req), isRecord(body) ? body.endDate as string | undefined : undefined);
            if (!updated) throw new Error("HR_CONTRACT_NOT_FOUND");
            return updated;
        });
        res.json({ success: true, contract });
    } catch (error) { respondToHrError(error, res); }
});

app.post("/api/hr/contracts/:id/cancel", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !(await hasRole(principal, "HR_CONTRACT_CANCEL", res))) return;
    if (!hrRepository) { res.status(503).json({ success: false, error: "PERSISTENT_STORAGE_REQUIRED" }); return; }
    try {
        const contract = await runAudited(principal, "hr.contract.cancel", "hr_contract", routeId(req), {}, async () => {
            const updated = await hrRepository.cancelContract(principal.tenantId, principal.subject, routeId(req));
            if (!updated) throw new Error("HR_CONTRACT_NOT_FOUND");
            return updated;
        });
        res.json({ success: true, contract });
    } catch (error) { respondToHrError(error, res); }
});

app.use((
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction
) => {
    const parserError = error as {
        type?: string;
    };

    if (parserError?.type === "entity.parse.failed") {
        res.status(400).json({
            success: false,
            error: "INVALID_JSON"
        });
        return;
    }

    if (parserError?.type === "entity.too.large") {
        res.status(413).json({
            success: false,
            error: "PAYLOAD_TOO_LARGE"
        });
        return;
    }

    console.error("GHALAM-AI HTTP ERROR");
    res.status(500).json({
        success: false,
        error: "INTERNAL_SERVER_ERROR"
    });
});

export default app;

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
import { rateLimitApiRequest } from "./rate-limit";

const app = express();
const productService = new ProductService();
const security = new SecurityService();
const ragEngine = new RAGEngine();
const customerService = new CustomerProfileService();
const salesPipeline = new SalesPipeline();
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

app.use("/api", rateLimitApiRequest);
app.use(express.json({ limit: "100kb" }));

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
    res.json({
        status: "ok",
        system: "GHALAM-AI",
        version: "1.0.0"
    });
});

app.get("/health/live", (_req: Request, res: Response) => {
    res.status(200).json({ status: "alive", system: "GHALAM-AI" });
});

app.get("/health/ready", async (_req: Request, res: Response) => {
    if (!process.env.DATABASE_URL) {
        if (process.env.NODE_ENV === "production") {
            res.status(503).json({ status: "not_ready", error: "STORAGE_NOT_CONFIGURED" });
            return;
        }
        res.status(200).json({ status: "ready", storage: "memory" });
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
                });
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
        } catch (error) {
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
                const updated = await salesPipeline.move(id, nextStage, principal.tenantId);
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
        res.status(500).json({ success: false, error: "SALES_LEAD_UPDATE_FAILED" });
    }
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

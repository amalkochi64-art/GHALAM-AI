import express, {
    NextFunction,
    Request,
    Response
} from "express";
import { AuthenticatedPrincipal, hasValidJwtConfiguration, verifyAccessToken } from "./jwt-auth";
import { coreAdapter } from "./core-adapter";
import { ProductService } from "../../../core/product/service/product-service";
import { assertValidProduct, Product } from "../../../core/product/models/product-model";
import { SecurityService } from "../../../core/security/security-service";
import { sharedApprovalService } from "../../../core/admin/approval/service/approval-service";
import { RAGEngine } from "../../../core/rag/engine/rag-engine";
import { CustomerProfileService } from "../../../core/customer/profile/customer-profile-service";

const app = express();
const productService = new ProductService();
const security = new SecurityService();
const ragEngine = new RAGEngine();
const customerService = new CustomerProfileService();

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

function hasRole(principal: AuthenticatedPrincipal, action: string, res: Response): boolean {
    if (security.checkPermission(principal.roles, action)) return true;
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

        try {
            const result = await coreAdapter.process({
                ...validation.request,
                tenantId: principal.tenantId,
                userId: principal.subject,
                roles: principal.roles,
                data: {
                    ...validation.request.data,
                    customerId: principal.subject
                }
            });

            res.json({
                success: true,
                result
            });
        } catch (error) {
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
        }
    }
);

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
    if (!principal || !hasRole(principal, "PRODUCT_CREATE", res)) return;
    if (!req.is("application/json") || !isRecord(req.body)) {
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
        return;
    }
    try {
        const { tenantId: _ignoredTenantId, ...productFields } = req.body;
        const product = productFields as unknown as Product;
        assertValidProduct(product);
        const created = await productService.create(product, principal.tenantId);
        res.status(201).json({ success: true, product: created });
    } catch (error) {
        const status = error instanceof Error && error.message === "PRODUCT_ID_ALREADY_EXISTS" ? 409 : 400;
        res.status(status).json({ success: false, error: status === 409 ? "PRODUCT_ID_ALREADY_EXISTS" : "INVALID_PRODUCT" });
    }
});

app.put("/api/products/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "PRODUCT_UPDATE", res)) return;
    if (!req.is("application/json") || !isRecord(req.body)) {
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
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
        const updated = await productService.updateProduct(id, productFields as Partial<Product>, principal.tenantId);
        res.json({ success: true, product: updated });
    } catch {
        res.status(400).json({ success: false, error: "INVALID_PRODUCT" });
    }
});

app.delete("/api/products/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "PRODUCT_DELETE", res)) return;
    try {
        const deleted = await productService.deleteProduct(routeId(req), principal.tenantId);
        if (!deleted) {
            res.status(404).json({ success: false, error: "PRODUCT_NOT_FOUND" });
            return;
        }
        res.status(204).end();
    } catch {
        res.status(500).json({ success: false, error: "PRODUCT_DELETE_FAILED" });
    }
});

app.get("/api/approvals", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "APPROVAL_LIST", res)) return;
    try {
        res.json({ success: true, approvals: await sharedApprovalService.list(principal.tenantId) });
    } catch {
        res.status(500).json({ success: false, error: "APPROVAL_READ_FAILED" });
    }
});

app.post("/api/approvals/:id/approve", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "APPROVAL_APPROVE", res)) return;
    try {
        const approval = await sharedApprovalService.approve(principal.tenantId, routeId(req), principal.subject);
        if (!approval) {
            res.status(404).json({ success: false, error: "APPROVAL_NOT_FOUND" });
            return;
        }
        res.json({ success: true, approval });
    } catch {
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
    if (!principal || !hasRole(principal, "RAG_WRITE", res)) return;
    if (!req.is("application/json") || !isRecord(req.body) || typeof req.body.id !== "string" || typeof req.body.text !== "string") {
        res.status(400).json({ success: false, error: "INVALID_KNOWLEDGE" });
        return;
    }
    try {
        const document = await ragEngine.addKnowledge(principal.tenantId, req.body.id, req.body.text);
        res.status(201).json({ success: true, document });
    } catch (error) {
        const duplicate = error instanceof Error && error.message === "VECTOR_DOCUMENT_ID_ALREADY_EXISTS";
        res.status(duplicate ? 409 : 400).json({ success: false, error: duplicate ? "KNOWLEDGE_ID_ALREADY_EXISTS" : "INVALID_KNOWLEDGE" });
    }
});

app.get("/api/customers", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "CUSTOMER_READ", res)) return;
    try {
        res.json({ success: true, customers: await customerService.listProfiles(principal.tenantId) });
    } catch {
        res.status(500).json({ success: false, error: "CUSTOMER_READ_FAILED" });
    }
});

app.get("/api/customers/:id", async (req: Request, res: Response) => {
    const principal = authenticate(req, res);
    if (!principal || !hasRole(principal, "CUSTOMER_READ", res)) return;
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
    if (!principal || !hasRole(principal, "CUSTOMER_CREATE", res)) return;
    if (!req.is("application/json") || !isRecord(req.body) || Object.keys(req.body).some(key => !["name", "phone", "email"].includes(key))) {
        res.status(400).json({ success: false, error: "INVALID_CUSTOMER" });
        return;
    }
    try {
        const customer = await customerService.createProfile(principal.tenantId, {
            name: req.body.name as string,
            ...(req.body.phone !== undefined && { phone: req.body.phone as string }),
            ...(req.body.email !== undefined && { email: req.body.email as string })
        });
        res.status(201).json({ success: true, customer });
    } catch {
        res.status(400).json({ success: false, error: "INVALID_CUSTOMER" });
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

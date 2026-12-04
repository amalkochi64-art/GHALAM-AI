import express, {
    NextFunction,
    Request,
    Response
} from "express";
import { coreAdapter } from "./core-adapter";
import {
    hasValidJwtConfiguration,
    verifyAccessToken
} from "./jwt-auth";

const app = express();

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
    (req: Request, res: Response) => {
        const secret = process.env.JWT_SECRET;

        if (!hasValidJwtConfiguration(secret)) {
            res.status(503).json({
                success: false,
                error: "AUTHENTICATION_NOT_CONFIGURED"
            });
            return;
        }

        const authorization = req.get("authorization") ?? "";
        const bearerMatch = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(authorization);
        const principal = bearerMatch
            ? verifyAccessToken(bearerMatch[1], secret as string)
            : undefined;

        if (!principal) {
            res.status(401).json({
                success: false,
                error: "UNAUTHENTICATED"
            });
            return;
        }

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
            const result = coreAdapter.process({
                ...validation.request,
                tenantId: principal.tenantId,
                userId: principal.subject,
                data: {
                    ...validation.request.data,
                    customerId: principal.subject
                }
            });

            res.json({
                success: true,
                result
            });
        } catch {
            console.error("GHALAM-AI CORE ERROR");

            res.status(500).json({
                success: false,
                error: "CORE_PROCESSING_ERROR"
            });
        }
    }
);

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
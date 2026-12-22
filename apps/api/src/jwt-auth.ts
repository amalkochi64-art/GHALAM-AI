import { createHmac, timingSafeEqual } from "node:crypto";

export interface AuthenticatedPrincipal {
    subject: string;
    tenantId: string;
    roles: string[];
}

interface JwtHeader {
    alg?: unknown;
    typ?: unknown;
}

interface JwtClaims {
    sub?: unknown;
    tenantId?: unknown;
    iss?: unknown;
    aud?: unknown;
    exp?: unknown;
    nbf?: unknown;
    roles?: unknown;
}

const EXPECTED_ISSUER = "ghalam-ai";
const EXPECTED_AUDIENCE = "ghalam-ai-api";
const MAX_TOKEN_LENGTH = 8_192;
const MAX_CLAIM_LENGTH = 128;
const ALLOWED_ROLES = new Set(["admin", "sales", "support", "marketing", "customer", "inventory", "purchasing", "accounting", "hr"]);

function decodeJsonObject<T extends object>(
    encoded: string
): T | undefined {
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
        return undefined;
    }

    try {
        const bytes = Buffer.from(encoded, "base64url");

        if (bytes.toString("base64url") !== encoded) {
            return undefined;
        }

        const value: unknown = JSON.parse(bytes.toString("utf8"));

        if (
            typeof value !== "object" ||
            value === null ||
            Array.isArray(value)
        ) {
            return undefined;
        }

        return value as T;
    } catch {
        return undefined;
    }
}

export function hasValidJwtConfiguration(secret: string | undefined): boolean {
    return typeof secret === "string" &&
        Buffer.byteLength(secret, "utf8") >= 32 &&
        !/^(replace|your_secret_here)/i.test(secret);
}

export function verifyAccessToken(
    token: string,
    secret: string
): AuthenticatedPrincipal | undefined {
    if (
        token.length === 0 ||
        token.length > MAX_TOKEN_LENGTH ||
        !hasValidJwtConfiguration(secret)
    ) {
        return undefined;
    }

    const parts = token.split(".");

    if (parts.length !== 3) {
        return undefined;
    }

    const [encodedHeader, encodedClaims, encodedSignature] = parts;
    const header = decodeJsonObject<JwtHeader>(encodedHeader);
    const claims = decodeJsonObject<JwtClaims>(encodedClaims);

    if (
        !header ||
        !claims ||
        header.alg !== "HS256" ||
        (header.typ !== undefined && header.typ !== "JWT")
    ) {
        return undefined;
    }

    const receivedSignature = Buffer.from(encodedSignature, "base64url");

    if (receivedSignature.toString("base64url") !== encodedSignature) {
        return undefined;
    }

    const expectedSignature = createHmac("sha256", secret)
        .update(encodedHeader + "." + encodedClaims)
        .digest();

    if (
        receivedSignature.length !== expectedSignature.length ||
        !timingSafeEqual(receivedSignature, expectedSignature)
    ) {
        return undefined;
    }

    const now = Math.floor(Date.now() / 1000);

    if (
        typeof claims.exp !== "number" ||
        !Number.isFinite(claims.exp) ||
        claims.exp <= now ||
        (claims.nbf !== undefined &&
            (
                typeof claims.nbf !== "number" ||
                !Number.isFinite(claims.nbf) ||
                claims.nbf > now
            ))
    ) {
        return undefined;
    }

    const audiences = Array.isArray(claims.aud)
        ? claims.aud
        : [claims.aud];

    if (
        claims.iss !== EXPECTED_ISSUER ||
        !audiences.includes(EXPECTED_AUDIENCE) ||
        typeof claims.sub !== "string" ||
        claims.sub.trim().length === 0 ||
        claims.sub.length > MAX_CLAIM_LENGTH ||
        typeof claims.tenantId !== "string" ||
        claims.tenantId.trim().length === 0 ||
        claims.tenantId.length > MAX_CLAIM_LENGTH
    ) {
        return undefined;
    }

    const roles = claims.roles === undefined ? [] : claims.roles;
    if (
        !Array.isArray(roles) ||
        roles.length > 16 ||
        !roles.every(role => typeof role === "string" && ALLOWED_ROLES.has(role))
    ) {
        return undefined;
    }

    return {
        subject: claims.sub.trim(),
        tenantId: claims.tenantId.trim(),
        roles: [...new Set(roles as string[])]
    };
}

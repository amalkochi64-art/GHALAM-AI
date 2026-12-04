import { createHmac } from "node:crypto";
import { hasValidJwtConfiguration, verifyAccessToken } from "./jwt-auth";

const secret = "test-secret-for-ghalam-ai-jwt-auth-32-bytes-minimum";

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "HS256", typ: "JWT" }): string {
    const content = `${encode(header)}.${encode(claims)}`;
    const signature = createHmac("sha256", secret).update(content).digest("base64url");
    return `${content}.${signature}`;
}

const now = Math.floor(Date.now() / 1000);
const validClaims = {
    sub: "user-1",
    tenantId: "tenant-a",
    iss: "ghalam-ai",
    aud: "ghalam-ai-api",
    exp: now + 60
};

if (!hasValidJwtConfiguration(secret) || hasValidJwtConfiguration("short") || hasValidJwtConfiguration("replace-me-with-a-long-secret-value")) {
    throw new Error("JWT secret configuration validation failed");
}
if (verifyAccessToken(sign(validClaims), secret)?.tenantId !== "tenant-a") {
    throw new Error("Valid access token was rejected");
}
if (verifyAccessToken(sign({ ...validClaims, exp: now - 1 }), secret)) {
    throw new Error("Expired access token was accepted");
}
if (verifyAccessToken(sign({ ...validClaims, aud: "wrong-api" }), secret)) {
    throw new Error("Wrong audience token was accepted");
}
if (verifyAccessToken(sign({ ...validClaims, roles: ["root"] }), secret)) {
    throw new Error("Unknown role token was accepted");
}
if (verifyAccessToken(sign(validClaims, { alg: "none" }), secret)) {
    throw new Error("Unsigned token was accepted");
}
const validToken = sign(validClaims);
if (verifyAccessToken(`${validToken.slice(0, -1)}x`, secret)) {
    throw new Error("Tampered token was accepted");
}
if (verifyAccessToken("not-a-jwt", secret)) {
    throw new Error("Malformed token was accepted");
}

console.log("JWT AUTH TEST: PASS");

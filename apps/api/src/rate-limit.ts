import { NextFunction, Request, Response } from "express";
import { FixedWindowRateLimiter } from "../../../core/security/fixed-window-rate-limiter";

const apiLimiter = new FixedWindowRateLimiter({ maxRequests: 120, windowMillis: 60_000, maxKeys: 10_000 });

export function rateLimitApiRequest(req: Request, res: Response, next: NextFunction): void {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const decision = apiLimiter.consume(key);
    res.setHeader("RateLimit-Limit", String(decision.limit));
    res.setHeader("RateLimit-Remaining", String(decision.remaining));
    if (!decision.allowed) {
        res.setHeader("Retry-After", String(decision.retryAfterSeconds));
        res.status(429).json({ success: false, error: "RATE_LIMIT_EXCEEDED" });
        return;
    }
    next();
}

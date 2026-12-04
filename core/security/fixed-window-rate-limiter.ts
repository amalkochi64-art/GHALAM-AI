export interface RateLimitOptions {
    maxRequests: number;
    windowMillis: number;
    maxKeys?: number;
}

export interface RateLimitDecision {
    allowed: boolean;
    limit: number;
    remaining: number;
    retryAfterSeconds: number;
}

interface WindowState {
    count: number;
    resetAt: number;
}

export class FixedWindowRateLimiter {
    private readonly windows = new Map<string, WindowState>();
    private readonly maxKeys: number;

    constructor(private readonly options: RateLimitOptions) {
        if (!Number.isInteger(options.maxRequests) || options.maxRequests < 1) throw new Error("RATE_LIMIT_MAX_REQUESTS_INVALID");
        if (!Number.isInteger(options.windowMillis) || options.windowMillis < 100) throw new Error("RATE_LIMIT_WINDOW_INVALID");
        this.maxKeys = options.maxKeys ?? 10_000;
        if (!Number.isInteger(this.maxKeys) || this.maxKeys < 1) throw new Error("RATE_LIMIT_MAX_KEYS_INVALID");
    }

    consume(key: string, now = Date.now()): RateLimitDecision {
        if (typeof key !== "string" || !key.trim()) throw new Error("RATE_LIMIT_KEY_REQUIRED");
        let state = this.windows.get(key);

        if (!state || state.resetAt <= now) {
            if (state) this.windows.delete(key);
            if (this.windows.size >= this.maxKeys) this.removeExpired(now);
            if (this.windows.size >= this.maxKeys) {
                return { allowed: false, limit: this.options.maxRequests, remaining: 0, retryAfterSeconds: 1 };
            }
            state = { count: 0, resetAt: now + this.options.windowMillis };
            this.windows.set(key, state);
        }

        if (state.count >= this.options.maxRequests) {
            return {
                allowed: false,
                limit: this.options.maxRequests,
                remaining: 0,
                retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - now) / 1000))
            };
        }

        state.count += 1;
        return {
            allowed: true,
            limit: this.options.maxRequests,
            remaining: this.options.maxRequests - state.count,
            retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - now) / 1000))
        };
    }

    private removeExpired(now: number): void {
        for (const [key, state] of this.windows) {
            if (state.resetAt <= now) this.windows.delete(key);
        }
    }
}

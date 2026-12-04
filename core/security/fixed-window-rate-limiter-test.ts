import { FixedWindowRateLimiter } from "./fixed-window-rate-limiter";

const limiter = new FixedWindowRateLimiter({ maxRequests: 2, windowMillis: 1_000, maxKeys: 2 });
if (!limiter.consume("client-a", 0).allowed) throw new Error("First request was incorrectly denied");
if (limiter.consume("client-a", 100).remaining !== 0) throw new Error("Remaining quota was not calculated");
const limited = limiter.consume("client-a", 500);
if (limited.allowed || limited.retryAfterSeconds !== 1) throw new Error("Fixed-window limit did not reject excess requests");
if (!limiter.consume("client-a", 1_000).allowed) throw new Error("Quota did not reset at the next window");
if (!limiter.consume("client-b", 1_000).allowed) throw new Error("A separate client did not receive an independent quota");
const capacity = limiter.consume("client-c", 1_000);
if (capacity.allowed || capacity.retryAfterSeconds !== 1) throw new Error("The limiter did not fail closed at its key-capacity bound");
console.log("FIXED WINDOW RATE LIMITER TEST: PASS");

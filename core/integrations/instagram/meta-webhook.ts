import { createHmac, timingSafeEqual } from "node:crypto";

export interface InstagramInboundEvent {
    accountId: string;
    senderId: string;
    externalMessageId: string;
    occurredAt: Date;
    kind: "dm" | "comment";
    text?: string;
    mediaId?: string;
}

interface WebhookMessage {
    mid?: unknown;
    text?: unknown;
    is_echo?: unknown;
}

interface WebhookMessaging {
    sender?: { id?: unknown };
    timestamp?: unknown;
    message?: WebhookMessage;
}

interface WebhookChange {
    field?: unknown;
    value?: {
        id?: unknown;
        text?: unknown;
        from?: { id?: unknown };
        media?: { id?: unknown };
        timestamp?: unknown;
    };
}

interface WebhookEntry {
    id?: unknown;
    time?: unknown;
    messaging?: WebhookMessaging[];
    changes?: WebhookChange[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && value.length <= 256;
}

export function verifyMetaWebhookSignature(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    appSecret: string
): boolean {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 ||
        typeof appSecret !== "string" || appSecret.length < 16 ||
        typeof signatureHeader !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader)) {
        return false;
    }
    const received = Buffer.from(signatureHeader.slice(7), "hex");
    const expected = createHmac("sha256", appSecret).update(rawBody).digest();
    return received.length === expected.length && timingSafeEqual(received, expected);
}

export function parseInstagramWebhook(value: unknown): InstagramInboundEvent[] {
    if (!isRecord(value) || value.object !== "instagram" || !Array.isArray(value.entry)) {
        throw new Error("INSTAGRAM_WEBHOOK_PAYLOAD_INVALID");
    }
    const events: InstagramInboundEvent[] = [];
    for (const rawEntry of value.entry) {
        if (!isRecord(rawEntry) || !validId(rawEntry.id)) continue;
        const entry = rawEntry as unknown as WebhookEntry;
        const accountId = entry.id as string;
        for (const rawMessaging of Array.isArray(entry.messaging) ? entry.messaging : []) {
            if (!isRecord(rawMessaging) || !isRecord(rawMessaging.sender) || !isRecord(rawMessaging.message)) continue;
            const messaging = rawMessaging as WebhookMessaging;
            const message = messaging.message as WebhookMessage;
            const senderId = messaging.sender?.id;
            if (message.is_echo === true || !validId(senderId) || !validId(message.mid)) continue;
            const timestamp = messaging.timestamp;
            if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) continue;
            events.push({
                accountId,
                senderId,
                externalMessageId: message.mid,
                occurredAt: new Date(timestamp),
                kind: "dm",
                ...(typeof message.text === "string" && { text: message.text.slice(0, 10_000) })
            });
        }
        for (const rawChange of Array.isArray(entry.changes) ? entry.changes : []) {
            if (!isRecord(rawChange) || rawChange.field !== "comments" || !isRecord(rawChange.value)) continue;
            const change = rawChange as unknown as WebhookChange;
            const comment = change.value;
            const commentId = comment?.id;
            const senderId = comment?.from?.id;
            if (!validId(commentId) || !validId(senderId)) continue;
            const timestamp = typeof comment.timestamp === "number" && Number.isFinite(comment.timestamp)
                ? comment.timestamp
                : typeof entry.time === "number" && Number.isFinite(entry.time) && entry.time > 0 ? entry.time * 1000 : undefined;
            if (timestamp === undefined || timestamp <= 0) continue;
            events.push({
                accountId,
                senderId,
                externalMessageId: commentId,
                occurredAt: new Date(timestamp),
                kind: "comment",
                ...(typeof comment.text === "string" && { text: comment.text.slice(0, 10_000) }),
                ...(isRecord(comment.media) && validId(comment.media.id) && { mediaId: comment.media.id })
            });
        }
    }
    return events;
}

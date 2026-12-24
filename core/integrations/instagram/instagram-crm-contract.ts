import { InstagramInboundEvent } from "./meta-webhook";

export interface InstagramAccountBinding {
    tenantId: string;
    instagramAccountId: string;
    enabled: boolean;
}

export interface InstagramCrmInboundRecord {
    tenantId: string;
    channel: "instagram";
    externalAccountId: string;
    externalContactId: string;
    externalMessageId: string;
    occurredAt: Date;
    eventType: "dm" | "comment";
    text?: string;
    mediaId?: string;
    idempotencyKey: string;
}

export function toInstagramCrmRecord(
    binding: InstagramAccountBinding,
    event: InstagramInboundEvent
): InstagramCrmInboundRecord {
    if (typeof binding.tenantId !== "string" || !binding.tenantId.trim() || binding.tenantId.length > 128) {
        throw new Error("TENANT_ID_INVALID");
    }
    if (!binding.enabled) throw new Error("INSTAGRAM_ACCOUNT_DISABLED");
    if (binding.instagramAccountId !== event.accountId) throw new Error("INSTAGRAM_ACCOUNT_BINDING_MISMATCH");
    if (!event.senderId || !event.externalMessageId || !(event.occurredAt instanceof Date) ||
        !Number.isFinite(event.occurredAt.getTime())) {
        throw new Error("INSTAGRAM_EVENT_INVALID");
    }
    return {
        tenantId: binding.tenantId,
        channel: "instagram",
        externalAccountId: binding.instagramAccountId,
        externalContactId: event.senderId,
        externalMessageId: event.externalMessageId,
        occurredAt: new Date(event.occurredAt),
        eventType: event.kind,
        ...(event.text !== undefined && { text: event.text }),
        ...(event.mediaId !== undefined && { mediaId: event.mediaId }),
        idempotencyKey: "instagram:" + binding.instagramAccountId + ":" + event.externalMessageId
    };
}

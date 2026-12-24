import { createHmac } from "node:crypto";
import { parseInstagramWebhook, verifyMetaWebhookSignature } from "./meta-webhook";
import { toInstagramCrmRecord } from "./instagram-crm-contract";

async function run(): Promise<void> {
    const rawBody = Buffer.from(JSON.stringify({
        object: "instagram",
        entry: [{
            id: "ig-account-1",
            time: 1_797_000_000,
            messaging: [{
                sender: { id: "ig-customer-1" },
                timestamp: 1_797_000_000_000,
                message: { mid: "message-1", text: "قیمت میز مدیریت؟" }
            }]
        }]
    }));
    const secret = "test-meta-app-secret-0123456789";
    const signature = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
    if (!verifyMetaWebhookSignature(rawBody, signature, secret)) throw new Error("META_SIGNATURE_VALIDATION_FAILED");
    const invalidSignature = "sha256=" + (signature.slice(7, 8) === "0" ? "1" : "0") + signature.slice(8);
    if (verifyMetaWebhookSignature(rawBody, invalidSignature, secret)) throw new Error("META_SIGNATURE_INVALID_ACCEPTED");
    const events = parseInstagramWebhook(JSON.parse(rawBody.toString("utf8")));
    if (events.length !== 1 || events[0].externalMessageId !== "message-1" || events[0].kind !== "dm") {
        throw new Error("META_WEBHOOK_EVENT_NORMALIZATION_FAILED");
    }
    const commentEvents = parseInstagramWebhook({
        object: "instagram",
        entry: [{
            id: "ig-account-1",
            time: 1_797_000_000,
            changes: [{
                field: "comments",
                value: { id: "comment-1", text: "موجوده؟", from: { id: "ig-customer-2" }, media: { id: "media-1" } }
            }]
        }]
    });
    if (commentEvents.length !== 1 || commentEvents[0].kind !== "comment" ||
        commentEvents[0].senderId !== "ig-customer-2" || commentEvents[0].mediaId !== "media-1") {
        throw new Error("META_COMMENT_EVENT_NORMALIZATION_FAILED");
    }
    const echoEvents = parseInstagramWebhook({
        object: "instagram",
        entry: [{
            id: "ig-account-1",
            messaging: [{
                sender: { id: "ig-account-1" },
                timestamp: 1_797_000_000_000,
                message: { mid: "echo-1", text: "outbound", is_echo: true }
            }]
        }]
    });
    if (echoEvents.length !== 0) throw new Error("META_ECHO_EVENT_WAS_NOT_IGNORED");
    let malformedRejected = false;
    try {
        parseInstagramWebhook({ object: "instagram", entry: [{ id: "ig-account-1", messaging: {} }] });
    } catch {
        malformedRejected = true;
    }
    if (!malformedRejected) throw new Error("META_MALFORMED_COLLECTION_ACCEPTED");
    const record = toInstagramCrmRecord({
        tenantId: "ghalam-tenant",
        instagramAccountId: "ig-account-1",
        enabled: true
    }, events[0]);
    if (record.tenantId !== "ghalam-tenant" || record.idempotencyKey !== "instagram:ig-account-1:message-1") {
        throw new Error("INSTAGRAM_CRM_MAPPING_FAILED");
    }
    let crossTenantRejected = false;
    try {
        toInstagramCrmRecord({ tenantId: "other-tenant", instagramAccountId: "other-account", enabled: true }, events[0]);
    } catch (error) {
        crossTenantRejected = error instanceof Error && error.message === "INSTAGRAM_ACCOUNT_BINDING_MISMATCH";
    }
    if (!crossTenantRejected) throw new Error("INSTAGRAM_CROSS_TENANT_BINDING_NOT_REJECTED");
    let disabledRejected = false;
    try {
        toInstagramCrmRecord({ tenantId: "ghalam-tenant", instagramAccountId: "ig-account-1", enabled: false }, events[0]);
    } catch (error) {
        disabledRejected = error instanceof Error && error.message === "INSTAGRAM_ACCOUNT_DISABLED";
    }
    if (!disabledRejected) throw new Error("INSTAGRAM_DISABLED_ACCOUNT_NOT_REJECTED");
    console.log("INSTAGRAM META WEBHOOK TEST: PASS");
}
void run().catch(error => { console.error(error); process.exitCode = 1; });

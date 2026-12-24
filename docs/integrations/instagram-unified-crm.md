# Instagram integration — Claude + official Meta API

## Target architecture

GHALAM-AI CRM is the system of record. Both entry paths must resolve to the same tenant-scoped customer/contact, conversation timeline, lead, follow-up task and audit trail.

- Claude Marketplace plugin: operator workspace for inbox triage, drafting and individually approved replies. It is not the CRM database or a broadcast engine.
- Meta Graph API: first-party GHALAM-AI channel. Meta webhooks are verified, normalized and deduplicated before they enter the tenant's CRM inbox.
- CRM: owns customer identity resolution, lead stage, consent/opt-out, owner assignment, SLA and follow-up.
- Approval: drafting and sending are distinct permissions. High-risk replies, price/stock/guarantee commitments and non-standard claims require human approval.
- Audit: persist actor, tenant, channel account, external message/comment ID, approval ID, action, outcome and timestamp. Never put access tokens or full message bodies in audit logs.

## Current implementation in this branch

- core/integrations/instagram/meta-webhook.ts validates Meta's X-Hub-Signature-256 against the exact raw request body and normalizes inbound DM/comment events.
- core/integrations/instagram/instagram-crm-contract.ts maps normalized events to a CRM-ready record using an explicit tenant/account binding. Tenant identity is never accepted from a webhook payload.
- core/integrations/instagram/meta-webhook-test.ts covers signature verification, event normalization, account binding, disabled accounts and cross-tenant rejection.

This is the security and normalization foundation. It is not yet a live Meta connection: OAuth/token vault, durable event inbox, CRM repository write, webhook HTTP routes, outbound Graph API sender, Meta App Review and production verification remain deployment gates.

## Claude plugin — operator setup

The verified Marketplace listing is the RIA Systems Instagram plugin. It connects to the vendor-hosted mcp.lia.im/instagram service; it does not connect to the GHALAM-AI backend automatically.

1. Open Claude → Settings/Customize → Plugins (Marketplace) → Instagram.
2. Open Connectors and select Connect.
3. Review requested permissions and the vendor's connector terms/privacy notice before approving the Instagram Business/Creator account.
4. In Claude Code, alternatively run:
   /plugin marketplace add riasistemas/claude-plugins
   /plugin install instagram@riasistemas
   /reload-plugins
   Then authenticate from /mcp.
5. Use /instagram:configure to check connection state and /instagram:inbox for triage. Confirm the exact reply before sending.

Data protection decision: the remote connector's published policy says it stores connected-account DMs and encrypted access tokens on RIA Systems infrastructure while connected; deletion timing and subprocessors are described in its policy. This is a separate data processor from GHALAM-AI. Do not connect until the business accepts that data flow and has a lawful basis to process customer conversations. For a strict first-party data boundary, prefer the local Meta app path or the native GHALAM-AI connector once implemented.

## Meta app prerequisites

- Instagram Professional account (Business or Creator), with account/business configuration required by the selected Instagram API login product.
- Meta Developer app owned by the verified business where required by Meta.
- Configure the Instagram API product, OAuth redirect URI, webhook callback URL and verify token.
- Request only required permissions. For Instagram Messaging, Meta documents instagram_basic, instagram_manage_messages and pages_manage_metadata for the Page-linked login path; Instagram Login has its own instagram_business_* permissions. Confirm the exact permission family for the chosen login product in the current Meta dashboard/docs.
- Complete App Review/Advanced Access before serving non-role accounts or production webhook traffic where Meta requires it.
- Keep App Secret and access/refresh tokens in a server-side encrypted secret vault. Never commit them, return them to the browser, or place them in prompts/logs.

## Required production sequence

1. OAuth state/PKCE and callback validation; bind the authorized Instagram account to one tenant and record the granting admin.
2. Encrypt tokens at rest with authenticated encryption and a separately managed key; support rotation, revocation and least-privilege access.
3. Webhook GET challenge and POST raw-body signature verification; reject invalid signatures before parsing.
4. Durable inbox with unique (tenant_id, channel_account_id, external_event_id) idempotency and retry/dead-letter handling.
5. Resolve the contact by tenant + Instagram-scoped ID; create/update one CRM contact and append the event to its timeline. Never match people across tenants.
6. Enforce Meta messaging windows, permissions, rate limits, opt-out and recipient eligibility at send time.
7. Draft → approval request → authorized send → provider result → audit. An approval must be bound to the exact text hash, recipient, account and expiry so edited drafts cannot reuse it.
8. Add tenant-isolation, replay, duplicate-webhook, invalid-signature, revoked-token, rate-limit and approval-tampering tests.
9. Verify against a real Meta test account, then App Review and production readiness checks.

## Access-control baseline

- INSTAGRAM_INBOX_READ: assigned support/sales staff and managers.
- INSTAGRAM_DRAFT_REPLY: assigned support/sales staff and managers.
- INSTAGRAM_SEND_REPLY: explicitly authorized roles; require approval by default.
- INSTAGRAM_ACCOUNT_MANAGE: tenant admin/owner only.
- INSTAGRAM_AUDIT_READ: tenant admin/auditor only.

Every route must derive tenantId and actor from the authenticated principal, not request JSON or webhook content. A webhook's Instagram account ID must resolve through a server-side account binding before any CRM write.

## Operational safety

- No unsolicited bulk DMs, scraping, follower harvesting or circumventing Meta messaging windows.
- Do not promise a price, stock, delivery date, warranty or discount unless the corresponding GHALAM-AI product/policy data is current and authoritative.
- Use explicit customer consent/opt-out state for any marketing follow-up.
- Remote Claude connector and native GHALAM-AI integration are independent processors; disclose data flow and retention separately.

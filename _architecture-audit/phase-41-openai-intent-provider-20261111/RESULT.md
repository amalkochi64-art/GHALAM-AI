# Phase 41 — Optional OpenAI intent classifier

Date: 2026-11-11
Branch: `work/ghalam-ai-completion-20261031`
Starting HEAD: `5aa2f9615a055b2f1af7974d7af9b4d30b64954a`

## Changes
- Added optional OpenAI Responses API classifier for the Brain's intent classification stage.
- Constrained output to `sales`, `support`, or `general` using strict JSON Schema; validated the response again in code before routing.
- Sends only the current message, opts out of response storage, caps response tokens, and applies a 10-second timeout.
- Uses the existing local classifier when the key is absent/placeholder or when the provider fails.
- Added `OPENAI_MODEL` configuration and documented that external calls require a real key.

## Validation
- `npm run build` — passed.
- `npm exec -- tsx core/brain/reasoning/intent-provider-test.ts` — passed with a stub transport (no external request).
- `npm exec -- tsx brain-test.ts` — passed.
- `npm test` — passed after the async reasoning change.

## Limits
No live API call was made; no real API key was configured. Rate and cost behavior against a real account remains unverified. The classifier routes intent only; it does not generate user-facing natural-language responses.

## Recovery
Pre-edit copies, starting Git status, branch and HEAD are retained in this directory.

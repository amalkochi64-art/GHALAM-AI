# Phase 46 — Continuous integration

## Delivered

- Added `.github/workflows/ci.yml` to run on pushes, pull requests, and manual dispatch.
- CI uses Node.js 22, a dependency cache, `npm ci`, `npm run build`, and `npm test`; permissions are read-only for repository contents and the job has a 15-minute timeout.
- Documented the automated workflow in the root README.

## Verification

- The exact build and test commands configured in CI passed locally during phase 45. The workflow itself cannot be dispatched from this local workspace; its first hosted run remains the final GitHub-side verification.
- The CI configuration adds no external credentials or deployment actions.

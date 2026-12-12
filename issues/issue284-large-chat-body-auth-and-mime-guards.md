# Issue 284: Pre-Validation & Authorization-Bypass Persistent R2 Uploads via `largeChatBody` Middleware

- **Severity:** High
- **Target:** `gen.pollinations.ai/src/middleware/large-chat-body.ts`, `gen.pollinations.ai/test/large-chat-body.test.ts`
- **Branch / Commit:** `solution271-large-chat-body-auth-and-mime-guards` (`891302c`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/303

## Root Cause
On `POST /v1/chat/completions` requests with `Content-Length > 32 MiB`, `largeChatBody` runs before schema validation, model resolution, balance checks, and API key model-permission checks, streaming inline base64 data URLs directly into the privileged `c.env.MEDIA.upload(...)` RPC binding. This created three compounding flaws:
1. Delegated `ag_` agent run tokens (`c.var.auth.agentRun`) bypassed `media.pollinations.ai`'s `sk_`-only upload gate and persisted 30-day files into the victim's R2 bucket and D1 media library.
2. Zero-balance accounts, exhausted API key budgets (`pollenBalance <= 0`), and keys with `permissions.models: []` could persist up to ~75 MiB per request into R2 before downstream 400/402/403 rejection.
3. `type: "file"` (`file.file_url`) had no MIME allowlist, permitting arbitrary binary content types (such as `application/octet-stream`) to be hosted on `media.pollinations.ai`.

## Fix
- Gated `largeChatBody` before invoking `readLargeChatBody`: reject `c.var.auth.agentRun` (`403`), empty `permissions.models` (`403`), exhausted `pollenBalance <= 0` (`402`), and non-positive spendable account balance via the per-request cached `c.var.balance.getBalance(user.id)` (respecting `questPollenOnly`, `402`).
- Enforced an explicit case-normalized MIME allowlist (`application/pdf`, `text/plain`, `text/markdown`, `text/csv`, `application/json`) for `type: "file"` and used the normalized MIME type in the deterministic HMAC ID and upload metadata.

## Offline Verification
- Executed offline against the real `largeChatBody` Hono middleware (Node 24): RED confirmed all 5 unauthorized/zero-balance/disallowed-MIME cases uploaded 3 files each to `MEDIA.upload`; GREEN confirmed 403/402/400 with 0 uploads while valid funded `sk_` + `application/pdf` passed with 200 and 3 uploads.
- Added matching Cloudflare Workers Vitest integration tests in `gen.pollinations.ai/test/large-chat-body.test.ts` (`$0` live-probe spend).

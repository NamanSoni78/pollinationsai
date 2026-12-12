# Issue 312: Sandbox Discord Interactions Dot-Segment Webhook Traversal & Malformed Public-Key Crash

- **Severity:** Medium–High
- **Affected Files:** `gen.pollinations.ai/src/routes/sandbox-discord.ts`
- **Fix Branch:** `solution312-sandbox-discord-token-traversal-and-pubkey-guard` (`7fad438`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/349

## Root Cause
1. `receiveDiscordInteraction()` validated `interaction.token` against `/^[a-zA-Z0-9_.-]{1,512}$/`, permitting `.` and `..`. In `reportDiscordWakeFailure(job)`, `..` normalized `https://discord.com/api/v10/webhooks/${job.applicationId}/${job.token}/messages/@original` out of the token segment to `https://discord.com/api/v10/webhooks/messages/@original`.
2. `receiveDiscordInteraction()` called `crypto.subtle.importKey("raw", hexBytes(publicKey), ...)` without validating that `publicKey` is 64 hex characters, causing unhandled 500 errors on malformed keys.
3. `reportDiscordWakeFailure()` used `redirect: "manual"` instead of `redirect: "error"` and lacked `try/finally` around `response.body?.cancel()`.

## Offline Verification
- **RED:** Bundled `sandbox-discord.ts` with `esbuild` and invoked `reportDiscordWakeFailure` with `token: ".."`; observed outbound PATCH to `https://discord.com/api/v10/webhooks/messages/@original`.
- **GREEN:** `node --test` (`3/3` passing): dot-segment tokens produce 0 outbound fetches, valid tokens use `redirect: "error"`, and malformed `publicKey` returns HTTP `401` (`/usr/bin/bash` live spend).

## Fix
- Rejected `.` and `..` tokens in both `receiveDiscordInteraction()` and `reportDiscordWakeFailure()`, validated `/^[a-f0-9]{64}$/i` on `publicKey`, and enforced `redirect: "error"` + `try/finally` body cancellation.

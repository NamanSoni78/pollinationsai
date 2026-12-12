# Issue 205 — `POST /api/oauth/code` Accepts `pk_` `clientId` Owned by a Banned User

- **Severity:** High
- **Target:** `enter.pollinations.ai/src/routes/oauth.ts` (`lines 110-127`)
- **Branch:** `solution205-oauth-code-banned-client-pk`
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/235

## Root Cause
When `POST /api/oauth/code` validated a non-URL `clientId`, it called Better Auth's `c.var.auth.client.api.verifyApiKey({ body: { key: body.clientId } })` directly instead of `findPublishableClientKey` (`shared/auth/api-key-creation.ts:149-171`). Unlike `device.ts` and `api-key-creation.ts`, this skipped both `isUserBanned(owner)` and `prefix === "pk"` verification, allowing a banned developer's publishable key to continue issuing OAuth authorization codes.

## Fix
- Replaced direct `verifyApiKey` with `findPublishableClientKey(c.var.auth.client, drizzle(c.env.DB, { schema }), body.clientId)` and `parseMetadata(clientKey.metadata)`.

## Offline Verification
- Verified TypeScript transpile cleanly via `esbuild` ($0 live spend, no production probes).

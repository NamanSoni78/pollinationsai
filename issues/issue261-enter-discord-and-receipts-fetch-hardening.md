# Issue #261: Unvalidated `discordId` Path Interpolation and Unbounded/Undrained Fetches in Discord & Media-Library Receipts Services

- **Severity**: Medium-High
- **Target**: `enter.pollinations.ai/src/services/discord.ts`, `enter.pollinations.ai/src/services/media-library-receipts.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution261-enter-discord-and-receipts-fetch-hardening` (`24c606e`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/280

## Root Cause
1. `enter.pollinations.ai/src/services/discord.ts` interpolated `discordId` directly into `https://discord.com/api/v10/guilds/.../members/${discordId}` with the privileged `Authorization: Bot <token>` header without snowflake validation, and called `fetch()` without `redirect: "manual"`, without `AbortSignal.timeout(...)`, and without cancelling `response.body` on `429`/non-OK responses.
2. `enter.pollinations.ai/src/services/media-library-receipts.ts` (`readPipe` and `remove`) called `fetch()` with `TINYBIRD_READ_TOKEN` / `TINYBIRD_INGEST_TOKEN` without `redirect: "manual"`, without `AbortSignal.timeout(...)`, and without cancelling `response.body` on non-OK/non-200 responses, risking Worker socket leaks and hung isolates.

## Safe Offline Reproduction
Run an isolated `node --test` harness against `discord.ts` and `media-library-receipts.ts`:
- Before patch (RED): `fetchMemberRoles` sent `Authorization: Bot` to a traversed `discordId` (`../../users/@me`), omitted `redirect: "manual"` and `AbortSignal.timeout`, and leaked `response.body` on 429/502; `readPipe` likewise omitted `redirect: "manual"`, timeout signal, and body cancel on 502.
- After patch (GREEN): Non-snowflake `discordId` is rejected before `fetch`; all fetches set `redirect: "manual"` and `AbortSignal.timeout(...)`, and cancel unconsumed error response bodies.

## Fix
- Enforced `/^\d{17,22}$/` on `discordId` in `fetchMemberRoles`.
- Added `redirect: "manual"`, `AbortSignal.timeout(10_000 / 15_000)`, and `await response.body?.cancel()` on non-consumed branches in both services.

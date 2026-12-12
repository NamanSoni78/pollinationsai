# Issue 297: Discord Interactions Server Dot-Segment Webhook Token Traversal & Unbounded Concurrency/Memory

- **Severity:** Medium–High
- **Affected Files:**
  - `apps/discord-bots/family/azure/interactions.ts`
- **Fix Branch:** `solution297-discord-interactions-token-traversal-and-bounds` (`75b9d53`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/319

## Root Cause

1. **Dot-segment path traversal:** `serveInteractions()` validated `interaction.token` with `/^[a-zA-Z0-9_.-]{1,512}$/`, which accepted `"."` and `".."`. Interpolating `".."` into `https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original` normalized the outbound PATCH URL out of the webhook token segment to `https://discord.com/api/v10/webhooks/messages/@original`.
2. **Unbounded memory & concurrency:** The `processed` deduplication `Set` and its 15-minute `setTimeout` timers had no upper bound, and every accepted `202` request spawned an uncapped concurrent `generate()` execution against the shared org API key. The HTTP server also lacked explicit `requestTimeout` / `headersTimeout` bounds.

## Offline Verification

- **RED (pre-patch):** Bundled `apps/discord-bots/family/azure/interactions.ts` with `esbuild` and sent a local loopback request with `token: ".."` against mocked `globalThis.fetch`; observed HTTP `202` and outbound fetch to `https://discord.com/api/v10/webhooks/messages/@original`.
- **GREEN (post-patch):** `node --test` against bundled `interactions.ts` on `127.0.0.1` (`2/2` passing): verified `"."` and `".."` tokens return `400` with zero outbound fetches, and concurrent `generate()` calls are capped at `MAX_CONCURRENT_GENERATIONS = 8` (`$0` live spend).

## Fix

- Rejected `"."` and `".."` interaction tokens with HTTP `400`.
- Replaced the unbounded `processed` `Set` with a bounded `Map` (`MAX_PROCESSED_INTERACTIONS = 10_000`) that clears evicted timers.
- Bounded concurrent `generate()` executions (`MAX_CONCURRENT_GENERATIONS = 8`) with a graceful busy reply, set `server.requestTimeout = 10_000` and `server.headersTimeout = 5_000`, and returned the `Server` instance for clean lifecycle management.

# Issue 276 — Discord Interaction Server Unauthenticated `0.0.0.0` Bind, Dot-Segment `interaction.token` Traversal & Unbounded Concurrency/Memory

- **Severity:** High (unauthenticated local/network invocation of paid generation routes, webhook path traversal via `.`/`..` tokens, and unbounded concurrency/memory exhaustion in production Discord bots)
- **Affected (`upstream/main` `4378408`):**
  - `apps/discord-bots/family/azure/interactions.ts:22-116` (`serveInteractions`, used by `catgpt/bot.ts` and `opposite-prompt/bot.ts`)
  - `apps/discord-bots/polli/context.js:102-111` (`hourlyLimit`)
- **Fix branch:** `solution276-discord-interactions-auth-traversal-and-bounds` (`5af026b`, off `upstream/main` `4378408`) — **PR:** [#305](https://github.com/NamanSoni78/pollinationsai/pull/305)

## Root cause

1. `serveInteractions` bound unconditionally to `0.0.0.0` with no shared-secret authentication option, no HTTP server timeouts, no bound on concurrent `generate()` executions, and no size cap on the `processed` deduplication set.
2. The `interaction.token` validation regex `/^[a-zA-Z0-9_.-]{1,512}$/` permitted `.` and `..`, enabling path-segment traversal when constructing `https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`.
3. `hourlyLimit` in `apps/discord-bots/polli/context.js` retained all keys in its `Map` indefinitely without pruning expired entries or bounding map size.

## Safe verification (offline; $0 live spend)

- Transpiled `apps/discord-bots/family/azure/interactions.ts` with `esbuild` and syntax-checked `apps/discord-bots/polli/context.js` with `node --check`.
- Executed offline `node --test` (2/2 passing) against an ephemeral localhost `serveInteractions` server and `hourlyLimit`: verifies `401` on missing/invalid `DISCORD_INTERACTION_SECRET`, `400` on `.`/`..` tokens, `503` when `MAX_IN_FLIGHT` (`8`) is saturated, and expired-key pruning in `hourlyLimit`.

## Fix

- Add optional timing-safe `DISCORD_INTERACTION_SECRET` verification (`x-interaction-secret` or `Authorization: Bearer`), configurable `DISCORD_INTERACTION_HOST` defaulting to `127.0.0.1`, explicit rejection of `.`/`..` tokens, `MAX_IN_FLIGHT = 8` (`503`), `MAX_PROCESSED_IDS = 10_000` eviction, and HTTP server timeouts in `apps/discord-bots/family/azure/interactions.ts`.
- Prune expired keys and cap map entries (`maxEntries = 10_000`) in `hourlyLimit` (`apps/discord-bots/polli/context.js`).

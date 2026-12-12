# Issue 241 — Unauthenticated `POST /api/account/agents/:id/sync` Bypasses Owner Ban & Hidden Guards and Resurrects Deleted Workers

- **Severity:** High (ban/moderation bypass + orphaned Cloudflare Worker resurrection)
- **Affected:** `enter.pollinations.ai/src/routes/agents.ts:253-325, 717-746` and `enter.pollinations.ai/src/frontend-api.ts:25`
- **Base commit:** `pollinations/pollinations` `main` @ `15c191d` (2026-12-12)
- **Fix branch:** `solution241-agents-sync-ban-hidden-and-delete-race` (`39fb768`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/264

## Root Cause

`publicAgentSyncRoutes` is mounted at `/account/agents` ahead of `accountRoutes` without `auth()` or `assertNotBanned`. `syncCodeAgent(c, id)`:
1. Queries only `community_endpoint` without joining `user` to check `isUserBanned(owner)` and without checking `hiddenAt`.
2. Awaits external GitHub fetches (`resolveCodeAgentRepository` + `loadCodeAgentSource`) and then calls `deployCodeAgent(c.env, id, source)` without re-verifying row existence, and ignores `meta.changes === 0` on the post-deploy D1 update.

## Impact

1. **Ban & Admin-Hide Bypass:** Banned owners or unauthenticated callers can keep redeploying arbitrary GitHub revisions to `CODE_AGENTS` every 30 seconds and mutating D1 metadata on banned or admin-hidden agents.
2. **Delete-vs-Sync TOCTOU Resurrection:** If an agent is deleted while GitHub fetches or `deployCodeAgent` are in flight, `syncCodeAgent` uploads a fresh Worker script into `CODE_AGENTS` even after the D1 row is gone, leaving an orphaned live Worker.

## Safe Offline Verification (`$0` live spend)

- Transpiled `enter.pollinations.ai/src/routes/agents.ts` with `esbuild` (`0` errors).
- Verified via offline `node --test` (`1/1` pass) that `findSyncableCodeAgent` checks `isUserBanned` and `isNull(hiddenAt)`, runs again before `deployCodeAgent`, and triggers compensating `deleteCodeAgent` when post-deploy `meta.changes !== 1`.

## Fix

- Add `findSyncableCodeAgent(db, id)` joining `schema.user` and rejecting missing, hidden (`hiddenAt != null`), or banned-owner rows with `404`.
- Guard the cooldown claim and post-deploy D1 update with `isNull(schema.communityEndpoint.hiddenAt)`.
- Re-verify `findSyncableCodeAgent` immediately before `deployCodeAgent`, and call `deleteCodeAgent(c.env, id)` if the post-deploy D1 update affects `0` rows.

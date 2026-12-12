# Issue 242 — `POST /api/account/agents` and `PATCH /api/account/agents/:id` Bypass the 3-Hour Public Publication Cooldown

- **Severity:** Medium–High (moderation cooldown bypass + stale pending-visibility state)
- **Affected:** `enter.pollinations.ai/src/routes/agents.ts:528-545, 622-664`
- **Base commit:** `pollinations/pollinations` `main` @ `15c191d` (2026-12-12)
- **Fix branch:** `solution242-agents-publication-delay-and-pending-state` (`3b43c16`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/265

## Root Cause

Unlike `/api/account/my-models` (`routes/community-endpoints.ts:1135-1148`), which enforces the 3-hour `COMMUNITY_ENDPOINT_CHANGE_DELAY_MS` cooldown by queuing `visibility: "private"`, `pendingVisibility: "public"`, `pendingAt: now`:
1. `POST /api/account/agents` writes `visibility: input.visibility` directly (`"public"` immediately).
2. `PATCH /api/account/agents/:id` writes `visibility: data.visibility` directly (`"public"` immediately) and only clears `pendingVisibility`/`pendingAt` when `data.visibility === "private"`.

## Impact

1. **Immediate Publication Bypass:** Publishers can bypass the 3-hour public publication cooldown for `prompt_agent` and `code_agent` listings via `POST` or `PATCH /api/account/agents`.
2. **Stale Pending Metadata:** Promoting an agent with a queued `pendingVisibility: "public"` leaves non-null `pendingVisibility`/`pendingAt` alongside `visibility: "public"`.

## Safe Offline Verification (`$0` live spend)

- Transpiled `enter.pollinations.ai/src/routes/agents.ts` with `esbuild` (`0` errors).
- Verified via offline `node --test` (`1/1` pass) covering initial queue on `private -> public`, preserving `pendingAt` across repeated patches during cooldown, promoting and clearing pending fields after 3 hours, and clearing pending fields on cancellation to `private`.

## Fix

- Queue `visibility: "private"`, `pendingVisibility: "public"`, `pendingAt: now` in `POST /api/account/agents` when `input.visibility === "public"`.
- Compute `effectiveCommunityEndpointVisibility` in `PATCH /api/account/agents/:id` to enforce the 3-hour delay on `private -> public` transitions and clear stale pending fields upon promotion or cancellation.

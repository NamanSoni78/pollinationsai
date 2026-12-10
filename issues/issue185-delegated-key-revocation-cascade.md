# Issue 185 — Delegated key creation (upstream #21806) has no revocation cascade: keys minted by a `keys`-permission key survive their creator's revocation with full inherited authority

- **Severity:** High (persistence beyond incident response: a revoked credential class leaves planted keys that keep spending the account balance, keep `account:keys`, and keep minting further generations indefinitely)
- **Affected:** upstream open PR #21806 "feat: let keys with the keys permission create keys" @ head `5982b57e6` — `shared/auth/api-key.ts` (`queryApiKeyRow`, `toActiveAuthResult`), `enter.pollinations.ai/src/routes/account.ts` (DELETE `/keys/:id`), `shared/auth/api-key-creation.ts` (`createdByApiKeyId` write).
- **Fix branch:** `solution185-delegated-key-revocation-cascade` (`9c2eac8a72`, off the PR head) — fork PR [#211](https://github.com/NamanSoni78/pollinationsai/pull/211) (base `pr21806-base`, a mirror of the PR head, so the diff is exactly the fix).

## Root cause

The PR re-activates delegated key creation (the `keys` account permission, which #20988 had made session-only) and records the creating key in the child's `metadata.createdByApiKeyId` — but that field has **no enforcement consumer** (grep-verified: the only readers are the write itself, a telemetry label, and tests). Authentication (`toActiveAuthResult`, api-key.ts:638) checks only the key's own `enabled`/`expiresAt` plus the `byopClientKeyId` parent — the creator key is never consulted. The parent-dependency join pattern exists 40 lines away (BYOP client key) but was not applied to the delegated-creator relationship. The DELETE `/keys/:id` handler deletes exactly one row.

Containment that does hold (verified, keeps this a persistence bug rather than escalation): account-permission subset at create, model subset via `keyAllowsModelPermissions`, expiry subset, atomic budget carve-out, questPollenOnly inheritance, per-account + pre-auth action rate limits, and the zod permission allowlist. Children never exceed the parent — they merely **outlive** it.

## Attack (probe-verified on the PR head, offline, no network)

1. An owner grants a third-party app a `keys`-permission key (no budget) — the exact credential class this PR re-exposes.
2. The app mints a child that also holds `account:keys` (subset rule permits) with no budget.
3. The owner notices the compromise and revokes the delegated parent (DELETE → `{success: true}`).
4. **Unpatched PR head:** the planted child still authenticates (`GET /api/account/key` → `200, valid: true`) and mints a grandchild (`POST /keys` → 200). Bounded only by the subset rules, it can spend unlimited from the account balance (budgetless child draws the wallet), manage keys within its powers, and plant grandchildren indefinitely. Children appear in the dashboard under attacker-chosen names — detection is manual.

## Fix

Mirror the agent-run token lifecycle, which already dies with its parent key:

- `shared/auth/api-key.ts`: `queryApiKeyRow` left-joins the creator key row via `json_extract(metadata, '$."createdByApiKeyId"') = creator_key.id` (the same join shape the BYOP client key uses); `toActiveAuthResult` refuses the key when its creator is deleted or `enabled=false` (expiry propagates naturally: child `expiresAt ≤ parent.expiresAt` is enforced at create). Handles revoke and dashboard-disable, level by level.
- `DELETE /keys/:id` (owner session only; delegated callers do not cascade): additionally deletes everything the revoked key created, transitively (`deleteDelegatedDescendants`, frontier-walk over `metadata.createdByApiKeyId` within the owner's rows), so the dashboard does not keep dead planted rows.

No stale-cache hazard: the 10-second valid-key cache only serves three GET profile/usage paths (`CACHED_KEY_READS`) and never `POST /keys` or `GET /key`, so the probe legs are unaffected; revocation propagation matches the documented rotation window.

## Verification (RED → GREEN)

- **RED** (unpatched PR head): integration probe on the real worker (miniflare, no network) — child 200 `valid:true` after parent DELETE, grandchild minted 200. 1/1 passing (documenting the hole).
- **GREEN** (with fix): the probe fails exactly at the hole (child 401); the rewritten regression test in `account-keys.test.ts` passes — revoke parent → child 401, child + grandchild gone from the key list, owner-created control keys unaffected. `account-keys.test.ts` **41/41** (40 PR tests + 1 new), `api-keys` + `account-action-limits` **82/82**, `byop-markup` **43/43** (the joined auth row unchanged for BYOP), `tsc --noEmit` clean, biome clean.

## Dedup

No prior issue covers delegated-key lifecycle (issue119 is MCP API-key scope/origin enforcement; issue9 is Discord OAuth state). Found by subagent 92-C during the round-97 open-PR sweep; main-agent re-verified RED→GREEN before filing. Sibling rounds 92–96 (which filed 181–184) had no overlap.

## Notes for review

The fix is intentionally conservative: creator-death enforcement is level-by-level (a grandchild checks its own creator, so chains are covered); the dashboard cascade only runs for owner-session revocation, preserving the existing "a key can only revoke rows within its own powers" rule for delegated callers.

# Issue 179 — The enforce-mode media-cache salt (upstream PR #21707) is a static hand-bumped constant: policy changes — an env-only decision-model swap, tightened thresholds, a rubric edit — never rotate the namespace, so artifacts the *old* policy allowed keep serving indefinitely from the permanent, TTL-refreshed, identity-blind cache with no moderation re-check

- **Severity:** Medium (moderation-integrity at policy-change time: every pre-existing enforce-namespace cache entry generated under the old policy remains servable after the policy tightens — the exact entries a policy change exists to stop — until someone remembers to bump the string and purges R2; cache HITs are returned with no re-check)
- **Affected (upstream PR [#21707](https://github.com/pollinations/pollinations/pull/21707) "feat(safety): wire baseline moderation into image handler and cache", head `3dcf1bf44`, stacked on #21706 — open as of 2026-12-10):**
  - `gen.pollinations.ai/src/middleware/media-cache.ts:85-101` — the salt predicate yields only the constant `BASELINE_SAFETY_CACHE_VERSION`;
  - `shared/schemas/baseline-safety.ts:45` — `BASELINE_SAFETY_CACHE_VERSION = "baseline-v1"` (a single literal; nothing else feeds the key);
  - `gen.pollinations.ai/src/utils/baseline-moderation.ts` — `BASELINE_MODERATION_DECISION_MODEL` is **env-configurable** (default `elephant-1`, `:250-252`); the nine thresholds are hardcoded (`:256-266`); the rubric `BASELINE_DECISION_QUESTIONS` is code (`:17-52`) — none of the three reaches the cache key;
  - `src/utils/media-cache.ts:63-68` — the salt is appended as `__baseline_safety=<epoch>` to the key; `middleware/media-cache.ts:103-117` — a cache HIT returns the stored response before the handler runs: **no moderation re-check, ever**;
  - the underlying cache is the consolidated F-01 surface: permanent, TTL-refreshed on every read, identity-blind.
- **Fix branch:** `solution177-baseline-cache-policy-epoch` (`37a683e2f`, off the `pr21707-base` mirror = the PR head; branch prefix predates the renumber) — fork PR [#201](https://github.com/NamanSoni78/pollinationsai/pull/201) (base `pr21707-base`, the same mirror base as sibling PRs #188/#189). Upstream PR creation remains 403-blocked (token scope, standing since round 5).
- **Dedup:** issues 166 (pre-check gates on the *requested* provider — the fallback-coverage axis) and 167 (unclamped prompt → timeout → `error_bypass`) are the sibling #21707 wiring findings; issue 171 is the #21706 core *parser*; none touches the cache-key rotation axis. Round-84's subagent 80-C verified "cache keys correct (enforce-mode salted, shadow intentionally shared)" — salt *presence*, not policy coupling. F-01 (issues 1/15/40/71) is the cache's identity-blindness/permanence itself; this finding is the new interaction the moderation layer adds: a second, policy-coupled namespace whose invalidation is manual. Issue 157 is an unrelated header. Exact-id grep across all 177 filed issues: zero coverage of the salt's policy coupling.

## Root cause

The salt isolates "moderated" from "unmoderated" namespaces **within one policy epoch** and nothing more. The decision model can be swapped by env with no code change — precisely the situation in which a hand-bumped constant cannot be relied upon to rotate — and threshold/rubric edits are code changes that happen 40+ lines from the constant with no mechanical link. After either, `generateCacheKey(url, …, "baseline-v1")` produces the identical key for the identical request, and the HIT path serves the stored artifact the old policy allowed: on a permanent, TTL-refreshed cache, that is *indefinitely*.

## Safe repro (deterministic offline; live probes $0)

Standalone e2e copy of the scenario on the pristine PR head `3dcf1bf44` (the PR's own `imageCache` middleware harness, enforce mode, `scope=self_hosted`, a `vast` provider):

1. Warm with `BASELINE_MODERATION_DECISION_MODEL="elephant-1"` → `origin:1` (MISS).
2. Repeat → `origin:1` (HIT — the cache is warm).
3. Swap the env to `BASELINE_MODERATION_DECISION_MODEL="elephant-2"` (no code change) → **`origin:1` again** — **RED**: `expected 'origin:2' to be 'origin:1'` inverted, i.e. the entry the *previous* policy allowed is served to the new policy's callers.

With the fix, step 3 re-misses (`origin:2`): the namespace rotated with the policy. Unit pins additionally cover determinism, the readable epoch shape (`baseline-v1:elephant-1:<12 hex>`), and rotation on threshold and rubric changes.

## Fix

`baselinePolicyEpoch(config)` in `baseline-moderation.ts`: the salt becomes `<BASELINE_SAFETY_CACHE_VERSION>:<config.decisionModel>:<SHA-256 fingerprint of thresholds + rubric>`. The operator-facing version bump keeps working (it changes the prefix); the model and the policy fingerprint rotate the namespace automatically on every policy change. The middleware passes the derived epoch to `generateCacheKey` instead of the raw constant; shadow/off namespaces are unchanged (still unsalted, still shared — the PR's intended transition semantics).

## Verification

- **RED** on the PR head (standalone e2e, above); **GREEN** with the epoch (swap re-misses; warm-then-repeat still HITs).
- Unit pins: determinism (same config → same epoch), shape, and rotation on model/threshold/rubric changes (`baselinePolicyEpoch` accepts the policy as an argument for exactly this).
- `media-cache` + `baseline-safety-routes` + `safety` + `baseline-moderation` suites: **93/93 green** with the fix (15 in media-cache incl. the PR's own isolation test + 2 new; the rest unchanged). `tsc --noEmit` clean.
- Live-probe spend: **$0** — the whole verification runs offline through the PR's own vitest harness with fetch/env stubs.

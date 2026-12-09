# Issue 166 — The image pre-check (upstream PR #21707) gates on the REQUESTED model's provider only: a community primary that fails over to a vast GPU skips the whole input-stage moderation — the deepfake/CSAM input leg — while the post-check covers the served provider (the PR's own test pins that seam for one leg only)

- **Severity:** Medium-High (moderation-integrity: the input-stage half of the new baseline-moderation control is skipped exactly when the request is served by the platform's own GPU fleet; the output post-check still applies, so the gap is the unmoderated *input* — prompt decision call + reference-image vision/decision calls — driving a vast edit model)
- **Affected (upstream PR [#21707](https://github.com/pollinations/pollinations/pull/21707) "feat(safety): wire baseline moderation into image handler and cache", stacked on #21706 — open, unmerged as of 2026-12-10):**
  - `gen.pollinations.ai/src/image/handler.ts` — the pre-check gate `if (shouldRunBaselineModeration(baselineConfig, definition.provider))` uses the **requested** model's provider;
  - `gen.pollinations.ai/src/middleware/baseline-safety.ts` — `resolveActiveConfig(c)` reads `c.var.model?.definition.provider` alone;
  - while `enforceImageBaselinePostCheck` receives `servedProvider` explicitly (`resolveActiveConfig(c, [servedProvider])`), and the PR's own unit test *"checks servedProvider on post-check even if primary provider differed"* (`baseline-moderation.test.ts`) pins the intended served-provider semantics for the output leg — never applied to the input leg.
  - With the shipped scope (`BASELINE_MODERATION_SCOPE = "self_hosted"`), `shouldRunBaselineModeration` returns true only for `provider === "vast"` (`baseline-moderation.ts:270-277`). A request for a **community** model whose publisher listing declares a **vast** fallback (`shared/community-endpoints.ts` — publishers declare arbitrary `fallbacks: string[]`, `isUsableCommunityFallback` only checks pricing compatibility; the vast image models are catalog targets) has `definition.provider === "community"` → the pre-check never runs → when the primary fails over (the exact moment the fallback chain exists for), the vast GPU generation receives an **unmoderated prompt and unmoderated reference images**; only the final image gets the post-check. Bonus asymmetry: the cache-key bump `__baseline_safety` (`src/middleware/media-cache.ts`) also keys off the requested definition's provider, so those entries cache on the unmoderated key.
- **Fix branch:** `solution165-precheck-fallback-provider-coverage` (`7732e8ea0`, off the `pr21707-base` mirror = the upstream PR head; branch prefix predates the renumber) — fork PR [#188](https://github.com/NamanSoni78/pollinationsai/pull/188) (base `pr21707-base`, the #169/#170/#184 mirror-base precedent). Upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope (standing since round 5).
- **Dedup:** zero filed issues cover the moderation PRs (`ls issues/` at 165 — grep for baseline/moderation/servedProvider: only the round-79 kimi-k3 billing finding, unrelated mechanism). The sibling round-79 (session 71) audited merged-main #21704 and the coordinator commits — the moderation trilogy PRs were not in its window. **Renumber:** drafted as issue 165; renumbered to **166** after the sibling consumed 165 mid-flight (round-3 precedent — branch/PR keep their prefixes, this note carries the mapping).

## Root cause

The pre-check answers "should this request's *input* be moderated?" by looking at the requested model's provider — but the request's *serving* is decided later, by the fallback chain, and the moderation scope is a property of the **provider that actually generates** (the whole point of `self_hosted` scope: moderate what runs on the platform's own GPUs). The PR itself demonstrates the correct seam on the other leg: the post-check resolves its config from `[definition.provider, servedProvider]` and its own test documents that a "deepinfra" primary with `servedProvider: "vast"` still blocks. The input leg just never got the same coverage — the pre-check runs *before* `generateMediaWithFallback`, so `servedProvider` is unknown there, but `c.var.model.fallbackEntries` (the declared chain, `ModelVariables`) is exactly the pre-check-time equivalent.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/baseline-precheck-coverage.test.ts` (new, 3 cases, the PR's own `createBaselineApp` harness shape with `c.var.model.fallbackEntries` populated), run against the pristine PR head:

1. **RED**: community primary + vast fallback entry, enforce mode, benign decision/vision mocks → `expected 0 to be greater than or equal to 1` — **zero decision calls**: the entire input stage ran unmoderated.
2. Control: community primary + fal fallback (no moderated provider in the chain) → 0 calls, correctly skipped.
3. Control: vast primary → calls fire (the wired behavior is unchanged for direct vast models).

With the fix (case 1 → calls fire, 200), **3/3 green**. No production request; the whole verification is the PR's own module imports with fetch mocks.

## Fix

`resolveActiveConfig` includes `c.var.model.fallbackEntries`' providers in the covered chain (the pre-check-time equivalent of the post-check's `servedProvider`); the handler's gate (`shouldRunBaselineModeration(...) || fallbackProviders.some(...)`) includes the chain when deciding whether to run the pre-check (and thus whether to download reference images for moderation). Mirrors the PR's own served-provider seam; no behavior change for direct vast models or unmoderated chains.

## Verification

- New suite: **RED on the PR head → 3/3 GREEN** with the fix (both control cases isolate the seam).
- The PR's own baseline suites (`baseline-moderation` 666-line suite, `baseline-safety-routes`, `safety`, `media-cache`): **91/91 green** with the fix.
- `tsc --noEmit`: clean (gen package).
- Live-probe spend: **$0**; bounty key untouched.

## Residuals noted (below-gate, not filed)

- The queue-saturation inducer on the vision worker (16-slot queue → 503 → `error_bypass` under the open fail-mode) is a separate, policy-adjacent shape — recorded in the round-80 worklog.
- `enforceTextBaselinePreCheck` remains unwired by the PR (the text path has no pre-check call site) — an observation on the PR, not a bug.

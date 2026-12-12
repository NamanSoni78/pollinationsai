# Issue 347 — Text fleet rate sheets pin promo rates statically across their own documented cutovers (Gemini Flash intro 2027-01-01, Solar Mini launch 2026-12-16)

- **Severity:** Medium–High (systematic quote/hold/settle drift on the Gemini Flash text primaries — Vertex-served, settled straight from the sheet, 2x under-bill platform-side from 2027-01-01; same defect class as the merged flux-3-image/flux-3.1 date-gated getters and sibling issue 345's mirelo cutover)
- **Affected:** `shared/registry/text.ts` (`google/gemini-3.7-flash`, `google/gemini-3.8-flash`, `upstage/solar-mini-4-5` cost blocks) and `shared/registry/text-fallbacks.ts` (both `:openrouter:vertex-global` route legs) — upstream `pollinations/pollinations` main @ `bdc4791f2c` (verified unchanged at the current tip `cb98fd569`)
- **Fix branch:** `solution347-text-sheet-cutover-getters` (`f30a8f932f`, off `origin/main bdc4791f2c`) — **PR:** [#406](https://github.com/NamanSoni78/pollinationsai/pull/406) (fork PR; upstream PR creation remains 403 for the token's scope, the standing fallback)
- **Dedup / lineage:** the merged flux-3-image / flux-3.1 date-gated getters (`image.ts:357-415`) are the fixed precedent for the same defect class; issue 345 (mirelo/sfx-2.0, cutover 2026-12-14) covers the audio-side cutover; maintainer branch `claude/mirelo-sfx-list-price` (unmerged, observed round 150) covers mirelo only — no filed issue covers the four text-side sheets (verified against the full ledger: grep for `gemini-3.7-flash` / `solar-mini` / cutover getter hits only issues 345/324 flux family). This issue completes the round-147 delivery that was interrupted mid-renumber (the original PRs #404/#405 were re-opened as #406/#407 with identical commits under the corrected indexes).

## Root cause

Four text-fleet rate sheets hard-pin promotional rates as static literals even though their own adjacent comments document a dated cutover:

| Sheet | Documented schedule | Static value today |
|---|---|---|
| `google/gemini-3.7-flash` (text.ts) | "promotional pricing runs through 2026-12-31; **list rates double on 2027-01-01**" | intro rates forever |
| `google/gemini-3.8-flash` (text.ts) | "introductory pricing ends 2026-12-31" (OpenRouter independently shows the 50%-off framing: standard $0.75/$3.75 = half of list) | intro rates forever |
| both `:openrouter:vertex-global` route legs (text-fallbacks.ts) | same schedule, x1.055 | intro rates forever |
| `upstage/solar-mini-4-5` (text.ts) | "OpenRouter launch rates through December 15 (UTC)"; OpenRouter lists the model as 90% off → list = 10x launch | launch rates forever |

Because the values are baked at build time, warm workers keep quoting the stale promo rates indefinitely after each cutover; the comment "need another update then" relied on a manual edit that nothing schedules or verifies.

## Impact

- The Gemini Flash primaries are **Vertex-served and settle straight from the sheet** (no receipt override), so from 2027-01-01 they would under-bill 2x platform-side: every turn quoted, held and settled at half its list price.
- The route legs and Solar Mini are quote/hold/list-side (Solar Mini settlement uses the actual OpenRouter receipt, so its money-side follows the receipt; the stale sheet still mis-quotes and mis-holds).
- Organic, silent, and compounding — the same class the repo already fixed for flux-3-image/flux-3.1 with a date-gated getter that reads the rate at request time.

## Safe offline verification ($0 live spend, deterministic)

New cutoff tests in `enter.pollinations.ai/test/cost-variants.unit.test.ts` (flux-3 precedent style): assert intro/list rates on both primaries (all 7 cost fields), the two route legs, and Solar Mini (3 fields) at `cutoff-1 / cutoff / cutoff+1` via fake-clock `vi.setSystemTime`, plus a sheet-settled billing row at list time:

- **RED on pristine `bdc4791f2c`:** the post-cutoff reads return the stale promo rates (2 cutoff tests fail) — re-verified this round in a throwaway worktree with the fix files reverted to pristine.
- **GREEN on the fix branch:** 75/75 in the suite.
- Regression gates (round-147 session, identical commits): gen `static-provider-fallbacks` + `model-registry` 180/180; gen `models-retrieve` 38/38; enter `effective-prices` snapshot (anchored 2026-10-05, unchanged) and `pricing-data` 65/65; `tsc --noEmit` clean (enter + gen); biome clean.

## Fix (fork PR #406)

Adopt the established flux-3-image getter convention:

- `geminiFlashIntroCost()` in `text.ts` reads intro rates before 2027-01-01T00:00Z and doubles them after, for all 7 cost fields of both primaries;
- `geminiFlashRouteCost()` in `text-fallbacks.ts` mirrors the schedule with the 5.5% credit fee for both vertex-global route legs;
- `solarMiniLaunchCost()` reads launch rates through December 15 (UTC, cutover 2026-12-16T00:00Z) and 10x list rates after, keeping the credit fee.

Comments updated to document the read-at-request-time rationale ("so warm workers also quote the cutover").

**Notes:** Solar Mini's post-date 10x value is derived from OpenRouter's "90% off" listing; settlement uses the actual provider receipt either way, so money-side is unaffected by that assumption (quote/hold/list only). **Spend:** `$0` live (100% offline through the repo's own vitest harness; bounty key unused).

# Issue 156 — Five post-sweep fallback legs inherit the Azure parents' 0.75 priceMultiplier onto their own full-rate cost sheets

- **Severity:** Medium (servedPrice and the effective-prices snapshot under-report by 25% on every request the five legs serve — the issue-47 class on legs that post-date that sweep)
- **Affected:** `shared/registry/text-fallbacks.ts` (`mistralai/mistral-large-4:mistral`), `shared/registry/audio-fallbacks.ts` (`microsoft/mai-transcribe-2:vercel`, `mai-voice-2.1:vercel`, `mai-voice-2.1-flash:vercel`), `shared/registry/image-fallbacks.ts` (`microsoft/mai-image-2.6-flash:openrouter`) — upstream `pollinations/pollinations` main @ `19642bc2c4` (2026-12-08)
- **Fix branch:** `solution156-leg-multiplier-parity` — fork PR [#177](https://github.com/NamanSoni78/pollinationsai/pull/177)
- **Dedup:** issue 47(a) filed the nine text-family instances; issue 52 row 18 the mistral-large-3:aws recurrence — all unmerged upstream. None of these five legs appears in any filed issue (exact-id grep); they were enumerated by the same systematic sweep that produced issue 155.

## Root cause

`mergeFallbacks` (`shared/registry/merge-fallbacks.ts:51-85`) spreads `...inherited, ...overrides` — `priceMultiplier` inherits from the parent when a route doesn't declare its own. Five legs added after issue 47's sweep override `cost` with **their own provider's full-rate list sheet** while inheriting the Azure parents' **0.75**:

| route | own-cost sheet | inherited |
|---|---|---|
| `mistralai/mistral-large-4:mistral` | Mistral direct list rates (0.7 / 0.07 / 2.1 per M) | 0.75 (Azure parent) |
| `microsoft/mai-transcribe-2:vercel` | Vercel `promptAudioSeconds` list rate (0.1/3600) | 0.75 |
| `microsoft/mai-voice-2.1:vercel` / `:flash:vercel` | Vercel `completionAudioTokens` list rates (22 / 15 per M) | 0.75 |
| `microsoft/mai-image-2.6-flash:openrouter` | OpenRouter fee-inclusive sheet (1.75 / 2.5 / 19 per M ×1.055) | 0.75 |

None documents a matching deal on the fallback provider — every rate comment cites the fallback provider's standard list rates. `calculateUsageBilling` computes `price = totalCost × priceMultiplier`, so callers are undercharged 25% on these legs while the platform pays the fallback provider's list rates. Measured on the issue-155 branch: `mistral-large-4:mistral`'s image line bills at 0.525/M effective vs the 0.7/M sheet.

## PoC (isolated red test on the real modules; pre-fix results)

`gen.pollinations.ai/test/fallback-multiplier-parity.test.ts` — 7 cases, all red on unpatched `19642bc2c4`:

- per-leg `priceMultiplier` assertions fail with `expected undefined to be 1` (the inherited 0.75 is not declared on the leg);
- the two `servedPrice` billing checks fail: `expected 0.00013 to be close to 0.00017` (the MAI image OR leg at 75% of cost) and the mistral direct leg likewise.

## Fix

`priceMultiplier: 1` on all five legs — the exact convention the maintainers' own invariant test applies to the gpt `:aws` family and issue 47's fix applied to the nine text-family instances (a fallback that defines its own cost serves at that provider's real rates).

## Verification

- New suite 7/7 green (red 7/7 on unpatched main); `static-provider-fallbacks` + `model-registry` 172/172 green; `tsc --noEmit` clean.
- No live probes; $0 spend.

## Renumber note

First filed as issue 153 (`solution153-leg-multiplier-parity`, fork PR #172, pushed 09:07 UTC — first claim with a live PR) and renumbered to **156**, yielding 153 to the concurrent `solution153-zero-cost-receipt-fallback` session (pushed 09:12 UTC) per the worklog round-66 "next index 154" accounting; PR #172 closed as superseded-by-rename, branch renamed.

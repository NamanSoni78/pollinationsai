# Issue 155 — Vision input bills $0 on the 24 post-sweep routes (new-model fleet: ling-3.2, inkling-2, glm-5.4, minimax-m4, muse-ember, step-5, bison-1, groundhog-1, d1.3-ultra, subq-*, lightning-text, mistral-large-4:mistral, heygen)

- **Severity:** High (caller-forcible free vision input on paid-only routes; image tokens contribute $0 to both the cost ledger and the caller's price while the platform pays the provider)
- **Affected:** `shared/registry/text.ts` (16 primary sheets) and `shared/registry/text-fallbacks.ts` (9 fallback legs) — upstream `pollinations/pollinations` main @ `19642bc2c4` (2026-12-08)
- **Fix branch:** `solution155-vision-input-rate-fleet-new-models` — fork PR [#176](https://github.com/NamanSoni78/pollinationsai/pull/176)
- **Dedup:** issues 46 (gpt-5.x family), 47, 49, 52 (residual fleet) and 132 (mistral-large-4 + :vercel) are the filed family instances — all unmerged upstream; **none of these 24 routes appears in any of the 150+ filed issue files** (exact-id grep; the earlier substring false-positives — step-5 inside step-5-preview, etc. — were reconciled against issue 52's actual table).

## Summary

The image-capable text routes added after the issue-46/52 fleet sweeps ship without the `promptImageTokens` rate line, on the same separately-reporting surfaces (Vercel AI Gateway, OpenRouter, Mistral direct, InferencePort) where `openaiUsageToUsage` carves image tokens out of `promptTextTokens`. `convertUsage` (`shared/registry/registry.ts:283-307`) zero-bills any line without a rate — its own comment calls it the "silent billing leak" hazard. Verified by systematic enumeration (499 (model, leg) rows across all six modality catalogs, cross-checked against every filed issue file):

| # | Route (provider) | Note |
|---|---|---|
| 1-2 | `inclusionai/ling-3.2-flash` / `ling-3.2-air` (openrouter) | full token-line billing |
| 3-4 | `thinkingmachines/inkling-2-mini` / `inkling-2-small` (openrouter) | receipt-billed; quote/hold side only |
| 5-6 | `z-ai/glm-5.4` (vercel) + `:openrouter:primeintellect` leg | glm-5.4's `priceFromUsage: true` quote made image input **free at the price level** even though the vercel receipt settles cost |
| 7-8 | `minimax/minimax-m4` (vercel) + `:openrouter` leg | vercel split live-proven (issue 45) |
| 9-10 | `meta/muse-ember` (vercel) + `:openrouter` leg | |
| 11-12 | `stepfun/step-5` (vercel) + `:openrouter` leg | |
| 13-16 | `baseten/bison-1`, `groundhog-1` (vercel, decision) + their `:openrouter:baseten` legs | decision routes parse image detail |
| 17-18 | `liquid/d1.3-ultra` (vercel, decision) + `:openrouter` leg | |
| 19 | `heygen/heygen-decision-1` (openrouter) | also missing `promptAudioTokens`/`promptVideoTokens` |
| 20 | `mistralai/mistral-large-4:mistral` (mistral direct) | parent sheet gains the line for the `expectInheritedRoute` guard (mirrors unmerged solution132) |
| 21-22 | `subquadratic/subq-savant-1.4`, `subq-snap-1.2` (vercel) | |
| 23 | `qwen/qwen4-35b-a3b:vercel` | leg cost drops the parent's priced image line (cost replaces wholesale) |
| 24 | `inferenceport-ai/lightning-text-v2` / `v2.1` (inferenceport) | reporting shape unverified; a dormant rate line is safe either way |

## PoC (isolated red test on the real modules; pre-fix results)

`gen.pollinations.ai/test/vision-input-rate-fleet.test.ts` — 48 cases, all red on unpatched `19642bc2c4` (49 pre-renumber): every fleet route's `cost.promptImageTokens` is `undefined` (expected-undefined-to-be-defined), and `{15 text, 76 image, 22 completion}` bills $0 on the image line (e.g. `ling-3.2-flash` image contribution $0.00000000 at a $0.3×1.055/M input rate that the provider charges). Controls: the priced siblings bill image tokens > $0.

## Fix

One rate line per route at the model's own input-text rate — the convention the priced siblings and the `qwen4-35b-a3b` parent document in-tree ("one input rate, so image input uses it too"), fee-inclusive on OpenRouter legs (matching each sheet's own text rates). A dormant line on a fold-behavior surface never fires (no reported image tokens → no usage line), so the patch is safe for surfaces whose reporting shape is still unverified (lightning-text). heygen-decision-1 additionally gains `promptAudioTokens`/`promptVideoTokens` at its text rate.

## Verification

- New suite 48/48 green with the fix (red 49/49 on unpatched main); `static-provider-fallbacks` + `model-registry` 220/220 green (the repo's own `expectInheritedRoute` structural guard initially caught the mistral-large-4 parent gap — the fix adds the parent line); `tsc --noEmit` clean.
- No live probes; $0 spend (all findings reproduce deterministically offline through `calculateUsageBilling` on the real merged registry).

## Cross-evidence (issue 156)

On this branch, `mistral-large-4:mistral`'s newly-priced image line bills at the sheet rate × the **inherited 0.75 priceMultiplier** (measured: 0.525/M effective vs 0.7/M sheet) — that leak is issue 156's separate fix.

## Renumber note

First filed as issue 152 (`solution152-vision-input-rate-fleet-new-models`, fork PR #171) and renumbered to **155** after the concurrent session-58 round claimed 152 for the PR-#21602 news-quadratic finding first (its PR #170 predates this round's push by 18 minutes); PR #171 closed as superseded-by-rename, branch renamed. The worklog registry's round-66 "next index 154" accounting (151/152/153 claimed) is respected.

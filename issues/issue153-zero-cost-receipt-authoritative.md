# Issue 153 — zero-cost provider receipts are authoritative in `reportedTextCost`: a `cost: 0` receipt settles a paid generation at $0 (caller price included) instead of falling back to the registry rate sheet

- **Severity:** High (billing integrity: platform cost AND caller price zeroed for the duration of any provider zero-receipt window — provider cost-computation failures, promotional/free-variant routing — on every affected model; the image fleet already fails closed on exactly this class)
- **Affected (upstream `main` @ `19642bc2c4`):** `shared/registry/gemini-billing.ts:157` — `reportedTextCost`'s acceptance guard is `cost >= 0`, so a receipt reporting `usage.cost: 0` (JSON body or terminal stream chunk), a Vercel gateway `provider_metadata.gateway.cost` of `"0"`, or a DeepInfra `estimated_cost: 0` returns `0` — which `rateAgainst` (`shared/registry/registry.ts:519-530`) treats as an **authoritative receipt**: `cost = {totalCost: 0}` and, for models without `priceFromUsage`, `price = {totalPrice: 0}`. No fallback to the registry sheet. Receipt plumbing verified end-to-end: non-stream tracking clones the raw completion before the client copy strips `cost` (`gen.pollinations.ai/src/text/handler.ts:522-535` → `middleware/track.ts:1012` `calculateUsageBilling`); streamed tracking preserves `usage.cost` in `streamEvents` (`track.ts:1641-1761`), which `reportedTextCost` scans in reverse.
- **Fix branch:** `solution153-zero-cost-receipt-fallback` (`0e8a926f4`, off `upstream/main` `19642bc2c4`) — fork PR [#173](https://github.com/NamanSoni78/pollinationsai/pull/173) (upstream PR blocked by the token's `pull_requests:read` scope, per the standing convention). Index claimed 09:12 UTC 2026-12-08, before the concurrent rounds 66-68 integrated — acknowledged in round 68's renumber note.
- **Dedup:** no filed issue covers text-receipt zero-cost acceptance. Issue 80/110/134 are the image-side fail-closed family this fix aligns text with; issues 91/120/123/124 & co. are *missing*-receipt settlements (receipt absent → $0), not *zero-valued* authoritative receipts. Round 68's independent reachability analysis (subagent B) reached the same conclusion and took no duplicate action; its InferencePort caveat is respected — InferencePort settles through `reportedInferencePortCost`, a different resolver this fix does not touch, and its PAYG zero-receipt pins (`static-provider-fallbacks.test.ts:1915, 2519`) stay green on the fix branch.

## Root cause

`reportedTextCost` was written to accept any finite non-negative receipt. But every text route that reports a provider receipt is `paidOnly` and pinned to paid endpoints, so a zero receipt is always anomalous for them: OpenRouter's `usage.cost` is "what it charged us" (in-repo comment, `text/chat/public.ts:46`) and legitimately reads `0` for free variants, launch promos and cost-computation failures during provider outages. During such a window **every** request on the model settles at $0 — both the recorded cost (margin observability, community rewards are keyed off served prices) and, without `priceFromUsage`, the caller's price. The image fleet already treats this as an invalid receipt: `openRouterImageModel.ts:473-480` rejects `providerCost <= 0` (the issue-113/134 convention, pinned by its tests). Text settlement was the outlier.

## Impact (per affected registry entry, current sheets)

- **Caller price fully zeroed** (no `priceFromUsage`): `upstage/solar-mini-4-5` ($0.01055/$0.0422 per 1M in/out), `thinkingmachines/inkling-2-mini` ($0.079/$0.317), `inkling-2-small` ($0.158/$0.528), `heygen/heygen-decision-1`, `google/gemini-2.5-flash-lite:search` (tokens **plus the $7.385/1K grounded-search fee and cache storage all wiped** — the platform's own AI-Studio cost on that route is $14/1K, ≈$0.29 per 20-search agent turn), the `:vercel` exa-search fallback (`VERCEL_EXA_SEARCH_BILLING`), and the `gemini-4-carbon/hydrogen/neon:openrouter:vertex-global` fallbacks.
- **Price protected but recorded cost zeroed** (`priceFromUsage`): `deepseek/deepseek-v4-pro`, `z-ai/glm-5.2` (deepinfra), `z-ai/glm-5.4` (vercel) + their OpenRouter fallbacks.

Per-request exposure is bounded by each sheet at max context (≈$0.01 solar … ≈$0.7 inkling-2-small … unbounded per search volume on the search model); exposure duration = whatever window the provider anomaly lasts.

## Safe reproduction (deterministic, offline; $0)

Isolated unit test in the enter unit project (`enter.pollinations.ai/test/zero-cost-receipt-fallback.unit.test.ts`, same style as `cost-variants.unit.test.ts`), **4 cases RED on `upstream/main` `19642bc2c4`**, 5/5 green on the fix branch (positive-receipt control green on both):

1. JSON receipt `{cost: 0}` on `upstage/solar-mini-4-5` → main bills `totalCost 0`; fix bills the sheet total `0.001477` (100K in + 10K out at the 1.055-scaled sheet).
2. Streamed terminal-chunk receipt `{cost: 0}` on `thinkingmachines/inkling-2-mini` → main `0`; fix `0.022155`.
3. `google/gemini-2.5-flash-lite:search` with `{cost: 0}` + 20 provider-reported searches → main `totalPrice 0` (fee wiped); fix `> 0.147`.
4. `priceFromUsage` model `deepseek/deepseek-v4-pro` with `{cost: 0}` → main `totalCost 0`; fix `> 0`.

No live probes (the defect is a pure settlement-arithmetic fact); live-probe spend: **$0**.

## Fix (fork PR #173, one commit `0e8a926f4`)

One line in `shared/registry/gemini-billing.ts`: `cost >= 0` → `cost > 0` (plus the rationale comment). A zero receipt now returns `undefined` — treated like any other missing receipt — so the registry sheet and adjustments apply (fail-closed, image-fleet convention). Scoped to `reportedTextCost` only; the legitimate InferencePort PAYG zero-receipt family (`reportedInferencePortCost`) is untouched.

**Verification:** RED→GREEN as above; enter unit project **757/757** (24 pre-existing file-level frontend import failures unchanged, present without the fix); gen `model-registry` + `static-provider-fallbacks` + `generateTextPortkey` **203/203** (including the InferencePort pins and the GLM-5.4 receipt-pricing test).

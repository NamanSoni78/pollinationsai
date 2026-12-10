# Issue 182 — IPAI-3 vision routes bill image input at $0 (flash / pro / max / ultra, added 2026-12-10)

- **Severity:** High (caller-forcible free image input on four paid-only vision routes; image tokens contribute $0 to the caller's price while the provider charges the platform for them)
- **Affected:** `shared/registry/text.ts` — `inferenceport-ai/ipai-3-flash`, `ipai-3-pro`, `ipai-3-max`, `ipai-3-ultra` — upstream `pollinations/pollinations` main @ `e1ee75d21f` (2026-12-10, model commits #21811/#21812/#21813)
- **Fix branch:** `solution182-ipai3-vision-input-rate` (`e92d5ef8ac`) — fork PR [#206](https://github.com/NamanSoni78/pollinationsai/pull/206)
- **Dedup:** the vision-input-rate class has been filed fleet-wide (issues 33/34/45/46/47/49/52/132/155) and the maintainers fixed the kimi-k3 instance themselves (#21759, 2026-12-10). None of the 180 filed issue files mentions any `ipai-3` route — these four sheets postdate every sweep (added 2026-12-10, the day the Kimi fix landed upstream).

## Root cause

The four new sheets declare `inputModalities: ["text", "image"]` (with `maxReferenceImages` unset but chat vision content accepted) but ship only the three text legs in `cost`:

```ts
"inferenceport-ai/ipai-3-pro": {
    paidOnly: true,
    priceMultiplier: 1,
    cost: {
        promptTextTokens: perMillion(2),
        completionTextTokens: perMillion(5.5),
    },                      // ← no promptImageTokens
    billing: { resolveTotalCost: reportedInferencePortCost },
```

`priceFromUsage` is false and `priceMultiplier` is 1, so the caller's price converts per-token through the rate sheet. On split-reporting receipts `openaiUsageToUsage` (`shared/registry/usage-headers.ts:205`) carves `prompt_tokens_details.image_tokens` out of the prompt total into `promptImageTokens`; `convertUsage` (`shared/registry/registry.ts:285-309`) then finds no rate and **bills the whole image line at 0** — the engine's own comment calls the missing-rate case "a silent billing leak" (`console.warn` + 0). Meanwhile the platform's cost settles from the InferencePort receipt (`payg_credits_charged`, which the provider computes over the full input including image tokens), so every image attachment is platform-paid and caller-free on a paid-only route.

## Safe repro (offline, deterministic — same standard as issue 155)

New suite `shared/ipai3-vision-input-rate.test.ts` bills `{promptTextTokens: 15, promptImageTokens: 76, completionTextTokens: 22}` through `calculateUsageBilling` on the real merged registry:

- **Red on unpatched `e1ee75d21f`:** `cost.promptImageTokens` is `undefined` on all four routes → the image line contributes $0.00000000 to the caller's price (4/4 tests fail at the `toBeDefined` pin).
- **Green with the fix:** the image line bills `76 × input rate` on each route (flash $0.40/M, pro $2/M, max $3.6/M, ultra $5.5/M — e.g. pro: 76 × 2e-6 = $0.000152); text/completion lines are bit-identical (control test).

No live probe: the bounty key is quest-balance-only and these routes are paid-only, so the spend gate refuses (`"This model uses the paid balance only"` — observed non-destructively, $0 spend). The InferencePort usage-reporting shape is therefore unverified either way — same posture as issue 155 row 24 (lightning-text, same provider), where a dormant rate line was accepted precisely because it is safe on fold-behavior receipts (a line with no reported usage never fires) and closes the leak on split receipts.

## Fix (one dormant rate line per route, at the route's own input-text rate)

```ts
cost: {
    promptTextTokens: perMillion(0.4),
    promptImageTokens: perMillion(0.4),   // ← flash; pro 2, max 3.6, ultra 5.5
    completionTextTokens: perMillion(1.6),
},
```

The in-tree convention ("one input rate, so image input uses it too" — `qwen4-35b-a3b` parent, and every Azure vision sibling priced by the kimi-k3 fix #21759). Patch files: `shared/registry/text.ts` (4 lines), the new suite, its `shared/vitest.config.ts` include, and the `enter` effective-prices snapshot (8 added cost/price lines — the exact snapshot convention the kimi-k3 commit itself used).

## Verification

- New suite red (4/4) on unpatched upstream, green (5/5) with the fix.
- Regression: shared suite **820/820**, `static-provider-fallbacks` **147/147** (the fallback-pair image-rate guard still holds), `community-model-rate-limit` **7/7**, enter `effective-prices` snapshot updated and green, `tsc --noEmit` (gen workspace, which typechecks the shared registry) clean.
- Live-probe spend this finding: **$0** (one refused paid-balance probe, one free-tier 404).

## Recommended maintainer follow-up

The static guard in `static-provider-fallbacks.test.ts` only covers the (model, route) pairs in the fallback-deployment table, so new vision sheets keep bypassing it — a registry-wide structural test (any `inputModalities` containing "image" ⇒ `cost.promptImageTokens` defined) would have caught all of the 46/52/155/181 classes at PR time. Not filed separately; folded into this report as a hardening note.

## Renumber note

First filed as issue 181 (branch `solution181-ipai3-vision-input-rate`, fork PR #204). A concurrent session’s own issue 181 (`issue181-stem-hold-xing-floor.md`, fork PR #203) landed on the `issues_mds` ledger first (commit `0243e6d5b0`), so this report is renumbered to **issue 182** — the same convention as the issue 152→155 renumber. PR #204 closed as superseded-by-rename; the fix branch was re-pushed as `solution182-ipai3-vision-input-rate` at the identical commit `e92d5ef8ac` and continues at **fork PR #206**. A third session’s `solution181-cash-leg-multiplier-pins` branch is untouched and expected to renumber onward.

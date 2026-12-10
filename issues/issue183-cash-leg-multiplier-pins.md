# Issue 183 — Seven cash-route fallback legs serve at 75% of their providers' list price: `priceMultiplier: 1` pins missing on aws/openai/replicate legs under Azure-credit parents (the #21704 `grok-4.7` family, inherited-sheet variant)

- **Severity:** High (revenue integrity: every request served by these legs under-bills 25% of the provider's cash list price; the effective-prices snapshot shows `price = 0.75 × cost` on all seven)
- **Affected:** `shared/registry/text-fallbacks.ts` (`openai/gpt-6.2-astra:aws`, `openai/gpt-6.2-sol:aws`), `shared/registry/image-fallbacks.ts` (`openai/gpt-image-2.5-flare:openai`, `openai/gpt-image-2.5-sunburst:openai`, `black-forest-labs/flux.1-kontext-pro:replicate`, `flux.1.1-pro:replicate`, `flux.2-pro:replicate`) on upstream `pollinations/pollinations` main @ `e1ee75d21f`.
- **Fix branch:** `solution183-cash-leg-multiplier-pins` — fork PR [#209](https://github.com/NamanSoni78/pollinationsai/pull/209) (PRs #205/#207 closed as superseded by the ledger renumber: concurrent sessions consumed index 181 for stem-hold-Xing and 182 for IPAI-3 vision-input).

## Root cause

A fallback leg that does not declare its own `priceMultiplier` inherits its **parent's**. Each of these seven legs' providers is a **cash route** — AWS Bedrock, the OpenAI API, Replicate — which bills the parent sheet's face value with no Azure startup credit, while the parent carries `priceMultiplier: 0.75` (Azure-credit pricing). `servedPrice` therefore silently applies the 0.75 discount to a route the platform pays at list:

| Leg | file:line | Provider | Worked example (from the live registry) |
|---|---|---|---|
| `openai/gpt-6.2-astra:aws` | text-fallbacks.ts:449 | aws | 100K-in + 10K-out: cost $1.20 ($8/M in, $40/M out) → servedPrice **$0.90**; every served request under-bills **$0.30** |
| `openai/gpt-6.2-sol:aws` | text-fallbacks.ts:456 | aws | same shape |
| `openai/gpt-image-2.5-flare:openai` | image-fallbacks.ts:180 | openai | 1M image-in tokens: cost $8 → price $6 |
| `openai/gpt-image-2.5-sunburst:openai` | image-fallbacks.ts:186 | openai | same sheet |
| `black-forest-labs/flux.1-kontext-pro:replicate` | image-fallbacks.ts:~209 | replicate | $0.04 image billed $0.03 |
| `black-forest-labs/flux.1.1-pro:replicate` | image-fallbacks.ts:~219 | replicate | the leg's own comment quotes "Replicate's official model: $0.04 per output image" — yet it serves at $0.03 |
| `black-forest-labs/flux.2-pro:replicate` | image-fallbacks.ts:~225 | replicate | 25% off **both** the megapixel lines and the $0.015 execution-fee billing adjustment |

The inconsistency is self-evident inside both files: every sibling cash leg already pins `priceMultiplier: 1` — `gpt-6.1-sol:aws`, `gpt-6-luna:aws`, `grok-4.6:aws`, `gpt-6.2-astra:openai`, `gpt-6.2-sol:openai`, every OpenRouter image leg. Seven shipped without the pin.

This is the **inherited-sheet variant** of the #21704 `grok-4.7` regression (ledger issue 164): that instance's leg had its own cost sheet; these seven inherit the parent's sheet verbatim, so the multiplier is the only lever. The engine evidence is the effective-prices snapshot: `openai/gpt-6.2-astra:aws` price = 0.75×cost, `flux.1.1-pro:replicate` cost 0.04 / price 0.03, `gpt-image-2.5-flare:openai` price = 0.75×cost.

## Safe repro (offline, unit-level)

`calculateUsageBilling` on the real registry, no network:

```ts
const billing = calculateUsageBilling({
    model: "openai/gpt-6.2-astra",
    usage: { promptTextTokens: 100_000, completionTextTokens: 10_000 },
    servedBy: TEXT_SERVICES["openai/gpt-6.2-astra:aws"],
    quotedBy: TEXT_SERVICES["openai/gpt-6.2-astra"],
});
// cost.totalCost = 1.20   (the sheet's face value)
// servedPrice    = 0.90   (0.75 inherited — the under-billing)
```

## Fix

Add `priceMultiplier: 1` to the seven legs (identical to the maintainer's own `gpt-5.3-codex:openai` convention and to fork issue-164's fix). The branch also re-pins the six earlier family instances (`mistral-large-4:mistral`, the three MAI Vercel audio legs, `mai-image-2.6-flash:openrouter`, `grok-4.7:xai`) that the open fork PRs (#186 et al) carry but upstream never merged, so the parity suite is green on this branch alone.

## Verification (RED → GREEN)

- **RED** (pre-fix registry): `fallback-multiplier-parity.test.ts` — 20/20 assertions fail: the 13-leg sweep pins (`expected 0.75 to be 1`) and the worked-number regressions (`expected 0.90 to be close to 1.20`).
- **GREEN** (post-fix): parity 20/20; `static-provider-fallbacks.test.ts` 147/147; effective-prices snapshot regenerated (13 legs' `price` now equals `cost` — e.g. `flux.1.1-pro:replicate` 0.03→0.04, `flux.2-pro:replicate` 0.01125→0.015); `tsc --noEmit` clean. Live-probe spend: $0 (all verification offline against the static registry).

## Dedup

- Ledger issues 47/153/156/164 cover the **own-cost-sheet** variant (legs that override `cost`); all are fork-branch-only, none landed upstream. No prior issue covers the **inherited-sheet** variant these seven legs exhibit — issues 34/45/46/49/132/155/165 are the vision-input-rate family (different mechanism: missing usage rates, not inherited multipliers).
- The six re-pinned instances are the still-unmerged fixes of issues 47/153/156/164 (bundled so the branch's test suite is self-contained green; noted in the PR body).

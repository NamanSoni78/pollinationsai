# Issue 164 — `x-ai/grok-4.7:xai` (the cash-paid last-resort leg) silently inherits the parent's new Azure 0.75 `priceMultiplier` onto its own xAI list-rate sheet: `servedPrice` and the effective-prices snapshot under-report real cash burn by 25% — a regression introduced by upstream #21704

- **Severity:** Medium (billing integrity: the internal cost ledger / servedPrice / runway analytics on the one leg that serves when both Azure quotas are exhausted; caller quotes and charges are `quotedBy`-pinned to the primary and stay correct — no user-facing over/under-charge)
- **Affected (upstream `pollinations/pollinations` main @ `0d171a842` — "feat: serve GLM-5.3, GLM-5.3-Flash, Kimi K3 and Grok 4.7 from Azure Foundry (#21704)", 2026-12-09; the leg was correct at `0d171a842^` and wrong at `0d171a842`):**
  - `shared/registry/text.ts` — the commit flips the `x-ai/grok-4.7` parent from `provider: "aws"` + `priceMultiplier: 1` to `provider: "azure"` + `priceMultiplier: 0.75` ("Azure startup credits pay this route; users pay 75% of list price").
  - `shared/registry/text-fallbacks.ts` — the pre-existing `x-ai/grok-4.7:xai` leg (added 2026-10-12) defines **its own full xAI list-rate cost sheet** (2 / 0.5 / 2 / 6 per M; long-context 4 / 1 / 4 / 12) with its own comment — "**Last resort: direct xAI is paid in cash, not Azure credits**" — and declares **no `priceMultiplier`**.
  - `shared/registry/merge-fallbacks.ts:76-77` — `merged[routeId] = { ...inherited, ...overrides, … }` spreads the parent's `priceMultiplier` onto every leg that doesn't declare its own.
  - `shared/registry/registry.ts` — `served.price = roundPollenLedgerAmount(totalCost * getPriceMultiplier(servedBy, …))`; `calculateUsageBilling` returns `servedPrice: served.price.totalPrice`, which flows into the usage events / economics dashboards (`gen.pollinations.ai/src/middleware/track.ts`).

- **Fix branch:** `solution164-grok47-xai-cash-multiplier` (`8015ddaee`, off the synced fork/main `14dc4f256` = upstream `0d171a842` + campaign fixes) — fork PR [#186](https://github.com/NamanSoni78/pollinationsai/pull/186). Upstream PR creation re-verified **403 `Resource not accessible by personal access token`** (the token's `pull_requests:read` scope, the standing blocker since round 5) — the fork PR is the review surface.
- **Dedup:** the multiplier-inheritance family — issue **47(a)** (nine text-family legs) and issue **156** (five post-sweep legs: `mistralai/mistral-large-4:mistral`, the three MAI Vercel legs, the MAI image OpenRouter leg; filed 2026-12-08 against `19642bc2c4`, one day **before** this instance was created) — both unmerged upstream; neither includes this leg (exact-id grep over all 163 filed issues: zero hits for `grok-4.7:xai`). Each new instance of the class has gotten its own issue (the campaign's own precedent), and this one is **introduced by the audited commit itself**: at `0d171a842^` the leg inherited the AWS parent's `1` and priced at cost; at `0d171a842` it inherited the Azure parent's `0.75`. The commit's other new legs (`:azure:datazone`, `moonshotai/kimi-k3:azure:fireworks`, `z-ai/glm-5.3:azure:fireworks`, `z-ai/glm-5.3-flash:azure:fireworks`) inherit 0.75 **policy-consistently** — they are paid in Azure credits by the commit's own documented deal — and are untouched by the fix.

## Root cause

`mergeFallbacks` merges a fallback leg as `{ ...parent-minus-identity, ...overrides }`: every undeclared field inherits from the parent, including `priceMultiplier`. The multiplier has two distinct meanings the merge conflates: on the **parent** it encodes the platform-side payment deal (Azure startup credits = 75% of list); on a **leg that overrides `cost` with its own provider's full list sheet** it would encode a discount that provider does not offer. Upstream #21704 moved the grok-4.7 family onto the Azure deal (parent 0.75) but did not pin the one leg that pays cash — and the leg's own comment documents that it is the cash exception. From that commit, every request the leg serves (both Azure quotas exhausted — the commit itself says the Global quota is fully used, making the datazone → xai legs the realistic serving path) records `servedPrice = 0.75 × xAI list rates` while the platform pays list in real cash: a silent −25% on the burn ledger, on exactly the fallback reserved for the quota-exhaustion scenario.

The maintainers' own invariant pins this exact convention: `gen.pollinations.ai/test/static-provider-fallbacks.test.ts` requires `priceMultiplier: 1` on `openai/gpt-5.3-codex:openai` — the own-cost cash leg under its own 0.75 Azure parent.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/fallback-multiplier-parity.test.ts` (the issue-156 suite, extended with the new instance), run against unpatched fork/main `14dc4f256` (= upstream `0d171a842`):

1. **registry invariant** — `TEXT_SERVICES["x-ai/grok-4.7:xai"].priceMultiplier` is the inherited `0.75` → **RED on unpatched** (`expected 0.75 to be 1`).
2. **servedPrice at cost, basic tier** — `calculateUsageBilling({ model: "x-ai/grok-4.7", usage: { promptTextTokens: 100_000, completionTextTokens: 50_000 }, servedBy: xaiLeg, quotedBy: parent })`: cash cost `0.5`, `servedPrice` records `0.375` → **RED** (`expected 0.375 to be close to 0.5`).
3. **servedPrice at cost, long-context tier** — 250K prompt + 50K completion: cash cost `1.6` (doubled 4 / 12 per M), `servedPrice` records `1.2` → **RED** (`expected 1.2 to be close to 1.6`).

With the one-line pin all three go **GREEN** (suite 10/10). No production request was made; the whole verification is the real registry modules through `calculateUsageBilling`. The visible drift is also pinned in the effective-prices snapshot: the leg's `price` block read 4.5 / 0.375 / 1.5 / 1.5 per M (×0.75) against its `cost` 6 / 0.5 / 2 / 2 — the snapshot regeneration is part of the fix.

## Fix

`priceMultiplier: 1` on `x-ai/grok-4.7:xai` (the `gpt-5.3-codex:openai` convention — a fallback that defines its own cost serves at that provider's real rates), plus the regenerated enter effective-prices snapshot and the parity-suite extension. One semantic line; no routing, fallback order, or user quote changes.

## Verification

- `fallback-multiplier-parity.test.ts`: **3 RED on unpatched → 10/10 GREEN** with the pin (new: the it.each row + two servedPrice-at-cost cases including the long-context variant).
- `static-provider-fallbacks` + `model-registry`: **171/171 green** (no conflicting pin on the leg; the precedent invariant untouched).
- `enter` `effective-prices.snapshot.test.ts`: **1/1 green** after the snapshot regen (price block == cost block on the leg).
- `tsc --noEmit`: clean.
- Live-probe spend: **$0**; bounty key balance untouched.

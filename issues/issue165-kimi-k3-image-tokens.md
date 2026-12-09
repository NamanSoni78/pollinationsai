# Issue 165 — `moonshotai/kimi-k3` bills its image input at $0 on both Azure routes #21704 shipped it on: the `cost` sheet kept only the three text legs while the model declares image input — every vision receipt under-charges 40% (image line zero-filled by the missing-conversion-rate path), on the Baseten primary and the Fireworks-on-Azure fallback that inherits the sheet

- **Severity:** High (billing integrity, the issue-46/52 class: image-capable route with no `promptImageTokens` rate; callers pay less than list on a Quest-open vision model and the served-price/economics ledger under-reports the same line — platform pays the provider for every image token billed as $0)
- **Affected (upstream `pollinations/pollinations` main @ `0d171a842b` — `feat: serve GLM-5.3, GLM-5.3-Flash, Kimi K3 and Grok 4.7 from Azure Foundry (#21704)`, 2026-12-09):**
  - `shared/registry/text.ts` (`moonshotai/kimi-k3`, lines 2963–2988) — the commit rewrote the route from Bedrock to Azure Foundry (`provider: "azure"`, `priceMultiplier: 0.75`) and rewrote the `cost` block to the "Azure Foundry Baseten Global Standard rates" — dropping the Bedrock-only `promptCacheWriteTokens` (correct: Azure emits no cache writes) **but not adding the image leg the Azure meter requires**. The entry simultaneously declares `inputModalities: ["text", "image"]`, `maxReferenceImages: 10`, and `description: "Work through programming tasks with images…"`; `gen.pollinations.ai/src/text/configs/modelConfigs.ts` sets `requiresBase64ImageUrls: true` on both routes, so image parts are actively accepted and sent.
  - `shared/registry/text-fallbacks.ts` (`moonshotai/kimi-k3:azure:fireworks`, lines 785–792) — the **new** Fireworks-on-Azure fallback declares only `{provider, addedDate}` and inherits the primary's leg-less cost (the merge-fallbacks spread), so the fallback zero-bills the image meter too.
  - Billing path: `shared/registry/usage-headers.ts` carves `prompt_tokens_details.image_tokens` out of `promptTextTokens` into its own `promptImageTokens` meter; `shared/registry/registry.ts` (`convertUsage`, line ~297) finds no conversion rate for the line and **warns + bills 0** (`"[registry] Missing conversion rate: model=moonshotai/kimi-k3 usageType=promptImageTokens … — billing 0 for this line"`).

## Root cause

#21704 migrated kimi-k3's serving from Bedrock (which reports image input inside the prompt total, billed at the text rate) to Azure Foundry Baseten (which reports image input as its own `prompt_tokens_details.image_tokens` meter). The rewritten cost sheet was checked against the three text meters but not against the model's declared image modality — so the migration turned "image input billed at the text rate" into "image input billed at zero". The sibling shipped in the same commit proves the omission is an oversight, not a policy: `moonshotai/kimi-k3.1-pro` (same publisher, same Azure Foundry, same `requiresBase64ImageUrls`) carries `promptImageTokens: perMillion(2.3)` with the explicit comment "Azure reports image input separately … both bill at the input rate"; `z-ai/glm-5.3-flash` (same polandcentral host, same `b10-*-pilot` Baseten deployment family) prices it at 0.15; `x-ai/grok-4.7` prices it on all three of its routes. The maintainers' own in-family precedent: commit `0060fd234c`'s review fix "fix: bill Azure DeepSeek 1017 image input tokens" added exactly this leg during the same Fireworks→Azure-for-Quest migration pattern.

## Safe repro (deterministic, offline; live probes $0)

On unpatched upstream main `0d171a842b`, `gen.pollinations.ai/test/static-provider-fallbacks.test.ts`:

1. **Fleet invariant (RED):** the it.each "serves %s from Baseten on Azure with a Fireworks-on-Azure fallback" now asserts that an image-modality model defines `cost.promptImageTokens` on **both** the primary and the fallback route — `moonshotai/kimi-k3` fails `expected undefined to be defined` while `z-ai/glm-5.3` (text-only, invariant skipped) and `z-ai/glm-5.3-flash` (has the leg) pass: differential proof the sibling config is the only difference.
2. **Money (RED):** `calculateUsageBilling({model: "moonshotai/kimi-k3", usage: {promptTextTokens: 400, promptImageTokens: 600, completionTextTokens: 100}, servedBy, quotedBy: primary})` returns `cost.totalCost` **0.0027** and prints the missing-conversion warning — the 600 image tokens contribute exactly **$0.00**. Expected with the leg: **0.0045** cost / **0.003375** price (×0.75) — a 40% under-charge for the receipt shape. Same numbers on the fallback route (inherited sheet).

With the one-line fix both go **GREEN**; full suite 148/148.

## Fix

`shared/registry/text.ts` — add `promptImageTokens: perMillion(3)` to the kimi-k3 cost (image bills at the input rate, the convention every Azure vision sibling follows; the `:azure:fireworks` fallback inherits the fixed sheet automatically) + regenerated enter `effective-prices` snapshot (4 rows: cost 3e-6 / price 2.25e-6 image legs on both routes) + the two RED tests above.

**Fix branch:** `solution165-kimi-k3-image-tokens` (`8e25951a61`, off upstream main `0d171a842b`) — fork PR [#187](https://github.com/NamanSoni78/pollinationsai/pull/187). Upstream PR creation re-verified **403 `Resource not accessible by personal access token`** (the token's `pull_requests:read` scope, standing since round 5) — the fork PR is the review surface.

## Verification

- `static-provider-fallbacks.test.ts`: **2 RED on unpatched main** (invariant `undefined to be defined`; billing `0.0027 ≠ 0.0045` with the warning printed) → **148/148 GREEN** with the fix (full file).
- Neighbors: `model-registry` + `model-permissions` **200/200**; `responses` + `generateTextPortkey` + `modelResolver` **263/263**; `shared` package **800/800**; enter `cost-variants` + `effective-prices` snapshot **73/73** (snapshot diff = exactly the 4 image rows).
- gen `tsc --noEmit`: **0**; biome clean; `package-lock.json` noise reverted.
- RED re-confirmed by stashing the fix after the GREEN run (differential: fix → 148/148, stash → 1 failed/2 passed, restore).
- Live-probe spend: **$0** (the one production request this round — the moderation liveness probe — 400-blocked pre-billing; see the worklog round-79 entry).

## Dedup and relationships

- **Issue 52** (the class-founding fleet report, filed @ `52fd0a6`, PR #61 **still open/unmerged**): its kimi-k3 hunks target the **old routing** this commit deleted (`kimi-k3:deepinfra`, `kimi-k3:fireworks` fallback routes; the primary's pre-#21704 Bedrock cost block). None of those code objects exist on current main — the residual it named has been **re-created on rewritten routes** by the audited commit. Per the campaign's own precedent (issue 164, filed round 78 against the same #21704 for the multiplier family: "each new instance of the class has gotten its own issue … this one is introduced by the audited commit itself"), this instance is filed separately: new primary sheet, new fallback leg, new billing evidence at the current baseline.
- **Issue 155** (vision-input rate fleet, round 67) covered *its* model set; kimi-k3 not among them.
- **Round 78's below-gate residual note** ("kimi-k3 vision-input rate absent on the Azure route — issue-46/52 class") is the same observation made without the billing math; this round's 40%-under-charge demonstration and RED→GREEN at the current baseline upgrade it to a filed, fixed instance. The sibling's own gate verdicts (issue 164 Medium for a ledger-only 25% drift with **correct caller charges**) make a 40% caller-visible under-charge on an unmerged-anywhere defect clearly above their bar.
- Not related to the sibling's grok finding (issue 164): different model, different defect (missing cost leg vs. inherited multiplier).

## Standing note for the maintainers

The generic route test still only checks route-keys ⊆ parent-keys; nothing asserts "image-modality ⇒ `promptImageTokens` priced". The fleet invariant added in the it.each here covers the three #21704 models; extending it registry-wide (the shape issue 52's report suggested) would close the class at review time.

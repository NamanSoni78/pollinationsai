# Issue 190 — the qwen3.7-plus direct `:alibaba` fallback leg was left on the pre-re-pin list: fallback-served requests bill ~38% more cost than the caller pays

- **Severity:** High (billing integrity — negative margin on every fallback-served request for a paidOnly flagship text model; the issue-183 cash-leg parity family, new instance, not pre-filed)
- **Affected:** `shared/registry/text-fallbacks.ts` `"qwen/qwen3.7-plus:alibaba"` (default + `long_context` cost blocks), on upstream/main `cae538bacd`; introduced by #21645 (`70b33afd55`) re-pinning only the primary OpenRouter leg of the base sheet
- **Fix branch:** `solution190-qwen-alibaba-rate-parity` (off upstream/main `cae538bacd`) — fork PR [#217](https://github.com/NamanSoni78/pollinationsai/pull/217)

## Root cause

#21645 ("bill qwen3.7-plus at OpenRouter's current Alibaba rates", landed 2026-12-11) moved the base sheet's cost to OpenRouter's newly-verified Alibaba list:

```
promptTextTokens:  perMillion(0.2208) * 1.055   // was perMillion(0.32) * 1.055
promptCachedTokens: perMillion(0.0448) * 1.055   // was perMillion(0.064) * 1.055
promptCacheWriteTokens: perMillion(0.2752) * 1.055  // was perMillion(0.4) * 1.055
promptImageTokens:  perMillion(0.2208) * 1.055   // was perMillion(0.32) * 1.055
completionTextTokens: perMillion(0.8808) * 1.055  // was perMillion(1.28) * 1.055
```

(×3 above the 256K `long_context` boundary, and its own comment still promises: "the direct Alibaba fallback reports them separately at the same rate.")

But the direct fallback leg `"qwen/qwen3.7-plus:alibaba"` in `text-fallbacks.ts` — the leg that actually serves the request when the OpenRouter route is unhealthy, priced from the base sheet per `calculateUsageBilling`'s servedBy/quotedBy split — kept the OLD 20%-off list it was first recorded with: `0.32 / 0.064 / 0.4 / 0.32 / 1.28` per million (×3 long_context). The parity between the two sheets was broken at the exact moment the base sheet comment re-asserted it.

## Safe repro (offline, non-destructive, $0)

Standalone replica against the repo's own billing helper (the issue-183 verification convention):

```ts
import { calculateUsageBilling, getRegistryModelDefinition } from "./shared/registry/registry.ts";
const b = calculateUsageBilling({
    model: "qwen/qwen3.7-plus",
    usage: { promptTextTokens: 1_000_000, promptImageTokens: 500_000, completionTextTokens: 1_000_000 },
    servedBy: getRegistryModelDefinition("qwen/qwen3.7-plus:alibaba"),
    quotedBy: getRegistryModelDefinition("qwen/qwen3.7-plus"),
});
// RED on upstream/main cae538bacd:
//   cost.totalCost = 5.28   price.totalPrice = 3.83176   margin = -1.44824
// GREEN with the fix (same replica): cost 3.632, price 3.83176, margin +0.19976
```

The `effective-prices.snapshot.test.ts` snapshot at `cae538bacd` pins the stale leg verbatim (`qwen/qwen3.7-plus:alibaba` → `promptTextTokens: 0.00000032` … `completionTextTokens: 0.00000128`), so the regression is visible in-repo without any live probe.

## Fix

Re-pin the `:alibaba` leg's default and `long_context` cost blocks to the same list the primary sheet now carries — **without** OpenRouter's 5.5% fee (the direct leg does not route through OpenRouter), so a fallback-served request bills the list price as cost while the caller still pays the base sheet's fee-loaded quote, earning that fee as margin — exactly the parity economics the base sheet's comment describes:

```
promptTextTokens: perMillion(0.2208)  →  long_context: perMillion(0.6608)
promptCachedTokens: perMillion(0.0448)  →  long_context: perMillion(0.1328)
promptCacheWriteTokens: perMillion(0.2752)  →  long_context: perMillion(0.8256)
promptImageTokens: perMillion(0.2208)  →  long_context: perMillion(0.6608)
completionTextTokens: perMillion(0.8808)  →  long_context: perMillion(2.6408)
```

Verification: RED/GREEN replica above; `effective-prices` snapshot regenerated (301 leg rows unchanged, only the `:alibaba` block moves); a new `cost-variants.unit.test.ts` regression test pins both legs (cost = list sum, price = list × 1.055, leg's own `priceDefinition` = list without fee, base's = list with fee) — RED on the unpatched sheet, 74/74 green with the fix, 140/140 across the three pricing suites, `tsc --noEmit` clean.

## Notes

- Impact direction: while the leg is stale, every fallback-served qwen3.7-plus request settles a provider cost 38% higher than the pollen collected from the caller (platform eats the difference on the long-context rates: −$1.44824 per 1M/0.5M/1M request). If instead Alibaba's direct list is still the old one, the base sheet over-charges callers ~31% — either way the two legs disagree, which is what this fix aligns (to the rates #21645 verified on 2026-12-08).
- Follow-up family (below-gate, recorded in WORKLOG): #21448's image-rate fallback deliberately excludes audio/video input lines — `heygen-decision-1` audio/video input and `inkling-small` audio input still bill $0; pre-filed Nova-2-lite class.
- Upstream PR creation not attempted beyond the standing probe (403 `pull_requests:read` scope); fork PR #217 is the review surface. The fork owner's own resubmission campaign (upstream #21936+) is the propagation path.

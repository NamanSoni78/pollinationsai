# Issue 162 — the HappyWan fal fallback bills every caller at the Standard-480p dollar: the hardcoded `units × $0.05` conversion makes the registry's Prime rates (and any fal promotion) dead code on the fal route (26.5% prime undercollection; 2× caller overcharge during a promotion)

- **Severity:** Medium-High (money-integrity on a `paidOnly` route family, in upstream PR #21653's proposed code — the defect ships with the fal fallback for `alibaba/happywan` / `alibaba/happywan-prime` / their `:fal` routes; the direction that hurts the platform is prime undercollection, the direction that hurts the caller is promotion non-passthrough)
- **Affected (upstream PR #21653 head `394a5e84`, ref `model/add-happywan` on tomdacatto/pollinations, base `8aa36f6c1d`, open as of 2026-12-08):** `gen.pollinations.ai/src/image/models/happyWanVideoModel.ts` (new file) — `callHappyWanFalAPI`:
  ```ts
  const unitCost = await falUnitPrice(endpoint, key);   // fetched live, then...
  ...
  const outputRate = primary.costVariants?.[resolution]?.completionVideoSeconds
      ?? primary.cost.completionVideoSeconds;
  const billedSeconds = (units * 0.05) / outputRate;    // ...not used in the conversion
  ```
  The pipeline bills `usage.completionVideoSeconds × registryRate(resolution)` — the same `outputRate` — so the denominator cancels algebraically and **the caller always pays `units × $0.05`**, whatever variant, resolution, or catalog price ran. The PR itself declares the prime registry rates (base 0.068, 720p 0.14, 1080p 0.28 — cost==price in `shared/registry/image.ts` and its own effective-prices snapshot) while its fal route can never bill them.
- **No compensating control:** the live `unitCost` the code already fetches before the paid submission is recorded only in `providerBilling` analytics; nothing else in the chain corrects the caller bill on this route.
- **Fix branch:** `solution161-happywan-fal-prime-rate` (off mirror base `pr21653-base` = PR #21653 head `394a5e84`; branch name keeps its pre-renumber index) — fork PR [#184](https://github.com/NamanSoni78/pollinationsai/pull/184) (base `pr21653-base`, the #169/#170 mirror-base precedent for fixes against open upstream PRs; upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope)
- **Dedup / lineage:** issue 161 (this session's renumber neighbor, concurrent session 67) is the seedream `promptImageTokens` sheet-rate hole — different model, different file, opposite mechanism (a rate that doesn't exist vs. a live price that is fetched and ignored); issue 128 (flux-3-max fal promo rates) kept the registry in sync with fal's list prices — this route bypasses the registry's prime rates entirely, so no registry edit can fix it; issue 153 (zero-cost receipts) is a fallback gate on provider receipts; issue 47/155 are rate-sheet completeness on merged routes. The fal-units billing convention this violates is the repo's own: `heygenAvatar6Model.ts` `(units * unitCost) / rate`, `wan3FalVideoModel.ts` deriving input seconds from `units * unitCost`, `fluxMaxVideoModel`'s "charge them at fal's live unit price" — and `falBillableUnits.ts`'s docstring ("The quantity fal billed for a request, **in the endpoint's pricing unit**").

## Root cause

fal's queue response reports `x-fal-billable-units` in **the endpoint's pricing unit**, and `falUnitPrice` returns that endpoint's live USD price per unit (the PR's own comment: "The catalog API supplies the actual unit price, including a promotion"). The conversion to registry-rate seconds must therefore multiply `units` by `unitCost` — the charge fal will actually make — not by the Standard family's base list dollar. The PR hardcodes `0.05`, which is only correct for the **standard** endpoints at **list** price — the single configuration where `unitCost === 0.05`. fal's public price sheets for the family: standard $0.05/$0.10/$0.20 per second at 480p/720p/1080p; prime $0.068/$0.14/$0.28 per second; a 50% launch promotion runs until 2026-12-14 (live `unitCost` = half of list on the promoted endpoints).

## Impact

Deterministic money arithmetic on the PR's own registry + code (the `outputRate` cancellation is pure algebra; no live call needed):

- **Prime undercollection (platform loses):** prime 1080p, fal reports 28 units at live `$0.068` → fal charges `28 × 0.068 = $1.904`; the route bills `28 × 0.05 = $1.40` — **26.5% undercollection**, and the registry's declared prime prices ($0.068–$0.28/s, asserted by the PR's own effective-prices snapshot) are dead code on the fal route. Prime at any resolution undercollects by the prime/standard price ratio (26.5–28.6%).
- **Promotion non-passthrough (caller overpays vs. the repo's fal-route convention):** during fal's 50% launch promotion, standard 480p 10 units at live `$0.025` → fal charges `$0.25`; the route bills `10 × 0.05 = $0.50` — **2× the actual charge**, where the established convention (fluxMax: "charge them at fal's live unit price"; avatar-6's `(units × unitCost)/rate`) passes the live price through.
- The fal fallback exists precisely for gateway failures on the primary routes — the traffic that lands on it is exactly the degraded-path traffic, billed wrong in both directions.

## Safe reproduction (deterministic, offline; $0)

1. **RED through the repo's own harness:** new fal-path cases in `gen.pollinations.ai/test/image/happyWanVideoModel.test.ts` (the PR shipped zero fal-path tests — its suite covered only the Replicate path). Mock `globalThis.fetch` for the fal endpoints (`api.fal.ai/v1/models/pricing`, `queue.fal.run` submission/status/response, the result's `x-fal-billable-units` header) — **2 RED on the PR head `394a5e84`**: prime case `expected 5 to be close to 6.8` (bills 5.0 s where `(28 × 0.068)/0.28 = 6.8` is fal's charge expressed at the registry rate); promo case `expected 10 to be close to 5` (bills 10 s where fal's $0.25 charge is 5 s at the $0.05 rate). Standard-at-list stays green on both sides (parity guard).
2. **Provider pricing facts** from fal's public model pages (`fal.ai/models/alibaba/happy-wan/text-to-video` etc.): per-second sheets and the 50%-off launch promotion as quoted above — no fal key and no generation needed; the pricing/catalog API is mocked in the test.

Live-probe spend **$0** (fully offline; the harness uses the repo's own vitest setup, no production request made).

## Fix (fork PR #184, one line + comment)

```diff
-const billedSeconds = (units * 0.05) / outputRate;
+const billedSeconds = (units * unitCost) / outputRate;
```

Convert the charge fal actually reports into seconds at the registry rate — the avatar-6 convention — so the caller pays what fal bills whatever endpoint and catalog price ran. `unitCost` is already fetched before the paid submission ("a pricing failure costs nothing", the wan-3 comment); the fix simply uses it.

**Verification:** RED→GREEN as above — fal-path tests **0 → 3** (prime live-charge, standard-at-list parity, promotion passthrough), 6/6 with the PR's own Replicate-path cases; sibling fal suites **83/83** (`heygenAvatar6`, `wan3FalVideo`, `fluxMaxVideoModel`, `falQwenImage21`, `falFallbackMediaModel`); `tsc --noEmit` clean on the fix branch.

> Renumber note (2026-12-08): this report was first drafted as `issue161` in parallel with session 67's seedream filing (their index claim landed at 16:49 UTC). It is renumbered to **issue 162**; the fix branch keeps its `solution161-happywan-fal-prime-rate` name and fork PR #184 is unchanged, per the round-3 renumber precedent.

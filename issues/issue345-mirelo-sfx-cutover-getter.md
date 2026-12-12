# Issue 345 — mirelo/sfx-2.0 pins its $0.010/s launch-promo rate past fal's 2026-12-14 cutover to $0.015/s: warm workers keep listing a 33%-stale price on a receipt-settled model

- **Severity:** Medium (money-integrity on a `paidOnly` video model — the listed-price half of the issue-128 class; settlement is receipt-authoritative, so this is the catalog/listed price and any registry-rate-based estimate that drifts, not the charge itself)
- **Affected:** `shared/registry/image.ts` (`mirelo/sfx-2.0` cost) — upstream `pollinations/pollinations` main @ `bdc4791f2c`
- **Fix branch:** `solution345-mirelo-sfx-cutover-getter` (`5f84713dd9`, off `origin/main`) — fork PR [#398](https://github.com/NamanSoni78/pollinationsai/pull/398)
- **Dedup / lineage:** the file's own convention already solves exactly this shape — `black-forest-labs/flux-3-image`'s `Date.now()` getter ("Read rates at request time so warm workers also quote the cutover") and issue 128's fix (flux-3-max cutover getters). Round 146 (W-B) deferred this candidate with the note that an in-flight maintainer branch `origin/claude/mirelo-sfx-list-price` (`fa3e4a9e57`, static `0.015`) is *not* an ancestor of HEAD — a static pin has the warm-worker gap the getter closes, which is the recommendation recorded there ("on merge, recommend the getter convention over the static pin").

## Root cause

fal bills mirelo-ai/sfx2.0 per returned second and switches from the launch promo to the list rate the day after tomorrow. Live provider pricing fact (fal's public model page, fetched 2026-12-13, non-destructive):

> "$0.010 per second through December 13, 2026 (33% off the standard $0.015 per second), then $0.015 per second."

The registry entry itself documents the cutover — "fal's price per returned second: $0.010 during Mirelo's launch promo, $0.015 from 2026-12-14" — but hardcodes `completionVideoSeconds: 0.01` with no `Date.now()` getter, so every read after 2026-12-14T00:00:00Z returns the promo rate forever (on cold workers and warm workers alike; a redeploy would not fix a static pin on the wrong side either — it would just flip to a static $0.015 that then breaks if fal ever promos again).

Settlement is already correct: `callMireloSfxAPI` fetches live `falUnitPrice(MIRELO_ENDPOINT)` and emits `providerBilling { units, unitCost }`, which overrides cost/price in `calculateUsageBilling` — fal's receipt is what the caller pays. The registry rate is the **listed price** the catalog publishes and the sheet any registry-based estimate reads.

## Impact

From 2026-12-14, every read of the sheet lists `$0.01/s` while fal charges `$0.015/s` — a 33% understatement on the public model catalog for a paid model, unbounded in time (the promo comment in the sheet is the only thing that ever reminded anyone). At the model's documented scale (up to the first 120 seconds of source), a full-length request lists `$1.20` while fal's charge is `$1.80`. The same family of registry reads feeds docs/API pricing surfaces that render from `cost`.

## Safe reproduction (deterministic, offline; $0)

1. Provider pricing facts from fal's public page (quoted above) — no key, no generation.
2. `gen.pollinations.ai/test/image/mireloSfxCutover.test.ts` — 3 tests with `Date.now()` pinned on both sides of `2026-12-14T00:00:00Z`: **RED 2/3 on pristine `bdc4791f2c`** (post-cutover reads return `0.01`, not `0.015`, at both `getCostDefinition` and the model-definition level; the pre-cutover side passes — the promo rate is still right today), **GREEN 3/3** on the fix branch.

Live-probe spend **$0**.

## Fix (fork PR #398)

Mirror the flux-3-image convention:

```ts
const MIRELO_SFX_PROMO_END = Date.parse("2026-12-14T00:00:00Z");
...
cost: {
    get completionVideoSeconds() {
        return Date.now() < MIRELO_SFX_PROMO_END ? 0.01 : 0.015;
    },
},
```

The rate is read at request time, so warm workers cross the cutover without a redeploy, and the sheet self-documents the promo window exactly like its flux-3 siblings.

**Verification:** new suite 3/3 green (both cutover sides + the catalog-level definition read); siblings green — `quote.test.ts` (incl. its mirelo deferred-quote case) + `falFallbackMediaModel.test.ts` (incl. the live `falUnitPrice` mock) + `videoFrameValidation.test.ts` + the new file **89/89**; gen `tsc --noEmit` clean; the enter `effective-prices` snapshot passes **unchanged** (it pins `Date.now()` at 2026-10-05, pre-cutover — zero snapshot drift by design).

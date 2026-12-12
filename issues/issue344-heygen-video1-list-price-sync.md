# Issue 344 — heygen/heygen-video-1 still quotes fal's expired $0.01/s launch promo on both resolution tiers (live prices are $0.02/s at 480p and $0.035/s at 768p): every quote/hold admits paid video at 28–50% of the real charge

- **Severity:** Medium-High (money-integrity on a `paidOnly` video family — the issue-128 quote-drift class; settlement itself is receipt-authoritative, the pre-flight admission control is what drifts)
- **Affected:** `shared/registry/image.ts` (`heygen/heygen-video-1` cost + the `768p` costVariant) — upstream `pollinations/pollinations` main @ `bdc4791f2c`
- **Fix branch:** `solution344-heygen-video1-list-price` (`c475526084`, off `origin/main`) — fork PR [#397](https://github.com/NamanSoni78/pollinationsai/pull/397) (upstream PR creation remains 403 for the token's `pull_requests:read` scope)
- **Dedup / lineage:** issue 128 (flux-3-max expired-promo rates) is the class precedent — that one drifted the *settlement* too because flux-3-max bills registry rates; this model settles on the fal receipt (`providerPriced: true` → `providerBilling` overrides cost/price in `calculateUsageBilling`), so exactly the quote/hold/listed-price half is stale. Round 146's fleet sweep (W-B) re-verified this as one of only three deferred candidates. Round 101's "heygen rate drift = issue-128 class" note referred to the avatar-6 pricing page — avatar-6 was verified complete by the same sweep; this is the video-1 sheet only.

## Root cause

The sheet was pinned on 2026-09-30 against fal's launch promotion: `$0.01/s at 480p and 768p until 2026-10-31`. fal's own comment in the sheet says so — "then $0.02/s (2026-10-24)" — but the 480p rate and the 768p variant were never updated after the promo expired, and the "then" rate only covers 480p (768p's live price is $0.035/s, not $0.02/s).

Live provider pricing facts (fal's public model page, fetched 2026-12-13, non-destructive — no fal key, no generation):

> "Video costs **$0.02** per second at **480p**, **$0.035** per second at **768p**, and **$0.075** per second at **1080p** and **2K**."

The promo ended 43 days ago; both tiers still quote it.

## Impact

The media quote path (`quoteMediaRequest` → `calculateUsageBilling` at registry rates) sets the estimate the balance gate and hold reserve against; settlement then charges the fal receipt (`falBillableUnits` × live `falUnitPrice`). The two sides have drifted apart:

- **480p, max-duration 15s request:** quote/hold `$0.15` (15 × $0.01) vs fal's charge `15 × $0.02 = $0.30` — admitted on 50% of the real charge.
- **768p, max-duration 15s request:** quote/hold `15 × $0.01 = $0.15` vs fal's charge `15 × $0.035 = $0.525` — admitted on **28.6%** of the real charge; the shortfall alone is `$0.375` per request.
- The same stale rates are the *listed* price on the public model catalog, so callers are quoted a price half to a third of what the receipt will bill.

No compensating control exists on this family: `billedSecondsFollowReference` is not set, so the quote is a defined number (not deferred-to-receipt), and the hold is that number.

## Safe reproduction (deterministic, offline; $0)

1. Provider pricing facts from fal's public page (quoted above) — no key, no generation.
2. `gen.pollinations.ai/test/image/heygenVideo1ListPrice.test.ts` — 4 tests, **RED 4/4 on pristine `bdc4791f2c`** (base sheet `completionVideoSeconds` is `0.01`, not the live `0.02`; the `768p` variant is `0.01`, not `0.035`; a 5s 480p quote is `0.05`, not `0.10`; a 5s 768p quote is `0.05`, not `0.175`), **GREEN 4/4** on the fix branch.

Live-probe spend **$0** (offline through the repo's own vitest harness; public pricing pages fetched read-only).

## Fix (fork PR #397)

```diff
 cost: {
     promptImageTokens: 0,
-    completionVideoSeconds: 0.01, // per sec at 480p
+    completionVideoSeconds: 0.02, // per sec at 480p
 },
 ...defineCostVariants(
-    { "768p": { completionVideoSeconds: 0.01 } },
+    { "768p": { completionVideoSeconds: 0.035 } },
```

Both tiers synced to fal's live list prices; the comment now records the promo's end date and the 2026-12-13 price check. No cutover getter is needed — the promo is already over and fal's page shows flat per-tier list prices.

**Verification:** new suite 4/4 green (both cutover-free tiers, sheet + variant + quote level); sibling suites green — `quote.test.ts` + `falFallbackMediaModel.test.ts` + `openRouterVideoModel.test.ts` + `videoFrameValidation.test.ts` + `costVariants-e2e.test.ts` + the new file **122/122**; gen `tsc --noEmit` clean; the enter `effective-prices` snapshot regenerated for exactly the `heygen/heygen-video-1` rows (6 lines, zero other drift).

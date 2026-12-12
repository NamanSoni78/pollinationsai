# Issue #305: PR #22013's $1 Community Call-Price Cap Subsidizes First-Party Fallback Inference at ~95% Discount (Private-Listing Platform-Loss Chain)

- **Severity:** High — direct, repeatable platform money loss (~20x spend multiplier per call), reachable by any account with no publisher allowlist
- **Target:** open upstream PR [pollinations/pollinations#22013](https://github.com/pollinations/pollinations/pull/22013) "feat: cap community model prices near our own catalog" @ head `c4513e77ee` (still open, unmerged — the code exists **only in the PR**, not on `main`)
- **Base Commit:** upstream PR #22013 head `c4513e77ee` (= `main` @ `4378408810` + 5 PR commits)
- **Status:** Confirmed offline by executing the PR's actual `shared/` + `track.ts` code (bun harness, no network); pre-merge day-one finding
- **Fix Branch:** `solution305-community-price-cap-serving-gate` (`29ee7f67cd`, based directly on the PR head; the fork branch `pr22013-base` mirrors the PR head so the PR diff shows only the amendment)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/331 (base `pr22013-base` — same pattern as PR #221 / `pr21916-base`)

## Root Cause

The PR clamps the caller's charge to `MAX_COMMUNITY_CALL_PRICE = 1` (`shared/community-endpoints.ts:68` at the PR head) whenever `quotedBy.provider === "community"` — PR commit `41a14805ba` deliberately widened the gate from the serving candidate to the quoted listing ("The $1 ceiling applies to every call priced at a community listing, **including calls its first-party fallbacks serve**"). But provider **cost** follows the **serving** model (`calculateUsageBilling`, `registry.ts`: cost from `servedBy`, price from `quotedBy`) and is never capped. Two enabling gates:

1. **Private listings bypass all price caps** — `enter.pollinations.ai/src/routes/community-endpoints.ts:734-736`: `if (queuesPublication) assertPriceLimits(targetPolicy)` runs only for models that will be public; anyone may register private endpoints for their own use (publishing is what requires the allowlisted account).
2. **`staticFallbackRejection` only requires every fallback target's cost sheet x max(multiplier,1) ≤ the listing's quoted rates** — so a listing priced at an expensive first-party model's own cost sheet passes validation with that model as its fallback.

## Impact Chain (concrete, offline-proven on the PR's own code)

Attacker (any account, no allowlist) registers a **private** community text listing priced at `openai/gpt-6-astra`'s long-context cost sheet ($20/$2/$25/$75 per 1M), `paidOnly: true`, `fallbacks: ["openai/gpt-6-astra"]`, endpoint URL pointing at a server that errors. Every call to `community/<attacker>/<name>` with a 900K-token prompt (astra context 1.05M) fails over to the first-party Azure/OpenAI model:

- settlement books **$21.75 provider cost** (platform pays the provider),
- `capCommunityPrice` clamps the attacker's charge to **$1.00** (`isImplausibleProxyUsage` does not apply — the serving candidate is first-party, not a proxy),
- **platform net: -$20.75 per call** — caller pays 4.6% of provider cost; ~20x spend multiplier ($100 of Pollen ≈ $1,800+ of frontier-model inference), repeatable at will.

Pre-PR the same call charged the uncapped $21.75 (charge ≥ cost, no loss) — **the loss is introduced by the PR itself**. A milder in-cap variant exists for public listings (e.g. `google/gemini-4-carbon` $4/$20 fallback: $4.60 cost → $1.00 charge). The community-**reward** leg was verified NOT exploitable (`resolveCommunityModelReward` clamps `rewardBase = Math.min(servedPrice, baselinePrice)`).

## Safe Offline Reproduction ($0 live spend)

Extract the PR-head tree (`git archive c4513e77ee shared`) and run a bun harness (no network) importing the real `communityModelDefinition` / `staticFallbackRejection` / `calculateUsageBilling` plus a verbatim copy of `capCommunityPrice`:

```
staticFallbackRejection(attackerListing → gpt-6-astra): null (ALLOWED as fallback)
uncapped caller price: 21.7500   provider cost booked: 21.7500
charged after cap:     1.0000    platform net per call: 20.7500 (LOSS)
subsidy ratio: caller pays 4.6 % of provider cost
```

## Fix (one gate, mirrors the PR's own v1)

`capCommunityPrice` now takes the serving `candidate` and applies the clamp **only when `candidate.communityEndpoint?.type === "proxy"`** — exactly the distinction the PR's own v1 `isProxyPriceOutOfBounds` (commit `3b6fcf5f10`) used: "Whatever usage a community proxy reports, no call of any kind is charged more than MAX_COMMUNITY_CALL_PRICE". First-party-fallback-served calls charge the listing's full quoted price, which `staticFallbackRejection` already keeps ≥ every target's cost sheet — no platform loss, no caller harm (the PR's own documented contract: "the caller still pays the community model's price for the served model's usage"). Proxy-served calls are clamped byte-identically to the PR head.

## Verification (offline)

- End-to-end loss scenario **with the fix**: charged **21.75 / platform net 0.00 / caller pays 100.0%**; control (the proxy itself serves): **still clamped to exactly 1.00**.
- Tests: the PR's own `bills a fallback's answer up to the listing's price ceiling` adapted to `bills a first-party fallback's answer at the listing's full price` (expects 2 for $200/1M x 10K tokens, first-party candidate fixture) + new `bills a proxy fallback's answer up to the quoted listing's ceiling` (expects 1); the PR's unchanged proxy tests (0.8 under-a-dollar / 1 over) untouched. Each computation replicated through the real `calculateUsageBilling` + the patched cap (the vitest pool needs workerd/miniflare, not installable offline — noted honestly; biome clean, bun transpiler parse OK).
- The capped `price.totalPrice` remains the single charge chokepoint (`handleBalanceDeduction`), so the gate covers both settlement sites (billed-error path and success path).

## Residuals (honest)

- In-cap **public** listings with first-party fallbacks: break-even after the fix (`staticFallbackRejection` enforces quoted ≥ cost).
- Proxy-served calls stay clamped at $1 by design; the booked "cost" (owner-declared sheet) can exceed $1 but the platform pays no upstream for proxies — its only payout is the reward, bounded ≤ charged. Always net-positive.
- Kept from the PR head: the finite/non-negative validation applies to all community-quoted calls (a NaN/negative price on a first-party-served call is unbilled — identical to PR-head behavior).
- Caveat: any future priced listing type without `type: "proxy"` would silently escape the cap (same caveat as the PR's own v1).

## Dedup

Checked against the pricing/fallback families: issues 10 (community self-reported usage overcharge — pre-PR code), 44 (token clamp zero-bills), 47/156 (fallback cost-sheet ledger accuracy), 95 (fallback paid-leg billedUsage dropped), 206 (wallet-hold sizing), 252-255/268 (unrelated deferred-queue legs), 269-304 sweep. `capCommunityPrice` / `MAX_COMMUNITY_CALL_PRICE` exist only in the unmerged PR — nothing filed covers this. Upstream PR window recon by sibling round 134b did not surface it.

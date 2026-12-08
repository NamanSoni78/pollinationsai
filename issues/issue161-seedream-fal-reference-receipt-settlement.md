# Issue 161 — Seedream fal edits bill every reference image at exactly $0: the edit path emits a `promptImageTokens` usage line no sheet in the chain can rate, so the ledger never sees fal's per-reference charges (silent billing leak, up to 10 references per request)

- **Severity:** Medium (money-integrity: sustained cost under-recording on a `paidOnly` route; the platform pays fal's per-reference charge while the ledger records only the flat $0.035 — the registry's own `convertUsage` "silent billing leak" warning fires on every such request)
- **Affected (upstream `main` @ `62aa6eb945`):**
  - `gen.pollinations.ai/src/image/models/falFallbackMediaModel.ts:96-112` — `FalImageFallback.billsReferenceImages: true` on `"bytedance/seedream-5.0-lite:fal"` with the comment *"Seedream bills each reference image"*;
  - the edit path's emission (`:165-173`): `usage: { promptImageTokens: params.image.length, completionImageTokens: 1 }`;
  - `shared/registry/image.ts:722-740` — primary `"bytedance/seedream-5.0-lite"` sheet: `cost: { completionImageTokens: 0.035 }` — **no `promptImageTokens` rate** (Replicate flat per-image pricing; the comment documents the intent);
  - `shared/registry/image-fallbacks.ts:379-384` — the `:fal` leg inherits that sheet (only `provider`/`addedDate`/`maxReferenceImages: 10` overridden), so neither the served leg's sheet nor the quoted primary's sheet can rate the emitted line;
  - `shared/registry/registry.ts:283-307` — `convertUsage` has no rate for `promptImageTokens` against either sheet: it logs `[registry] Missing conversion rate: model=bytedance/seedream-5.0-lite usageType=promptImageTokens amount=10 — billing 0 for this line` (fires twice — served *and* quoted sides) and bills the line at **0**.
- **No compensating control:** the fal receipt (`x-fal-billable-units` on the queue result) is available on the exact same response this adapter already fetches — `runFalJob` discards the headers (`falClient.ts:60-65`); nothing else in the chain reads fal's actual charge for this leg.
- **Fix branch:** `solution161-seedream-fal-reference-receipt-settlement` (off `upstream/main` `62aa6eb945`) — fork PR [#183](https://github.com/NamanSoni78/pollinationsai/pull/183) (upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope; re-point on request once a `pull_requests:write` token is provided)
- **Dedup / lineage:** issue 46 / issue 52 / issue 155 are the *text-fleet* vision-input lines (rate added to text sheets — different file/mechanism, their adapters serve models whose sheets got the rate); issue 113/134 are OpenRouter image *receipts* discarded on error paths (settlement, not a sheet-rate hole); issue 153 is zero-cost *receipts* settling paid generations (`cost >= 0` gate — this is the inverse: a real charge never recorded at all); the seedream *vercel* sibling (`bytedance-seed/seedream-5-5`, added 2026-11-17) prices `promptImageTokens: 0.008` and settles `providerBilling` (`seedreamVercelModel.ts:105-113`) — the same family's later legs got the correct shape, this 2026-09-01 fal leg was left with the un-ratable usage line.

## Root cause

The adapter author intended to bill fal's per-reference charge by emitting `promptImageTokens: params.image.length` as a billable usage line, but no cost sheet in the fallback chain ever received a `promptImageTokens` rate for this model: the primary's sheet is deliberately flat (Replicate's per-image pricing), the fal leg inherits it unchanged, and `convertUsage` silently zeroes every usage line whose rate is missing. The result: the adapter's own intent (`billsReferenceImages: true`) never landed anywhere — the reference images bill $0 on both the cost and price sides of the settlement.

## Impact

`POST /image` (or `/v1/images/...`) with `model=seedream-5.0-lite` when the primary (Replicate) fails over to the fal leg, with up to **10 reference images** (`maxReferenceImages: 10` on the leg):

- the ledger's cost record shows the flat **$0.035** (`completionImageTokens: 1 × 0.035`) while fal's actual charge includes the per-reference billing — every reference image is invisible to the platform's cost accounting (spend analysis, margin monitoring, the economics-provider-collection feed all read this ledger);
- the registry warns on **every** such request (twice per settlement — served and quoted sides), i.e. the codebase's own alerting already knows this line bills 0;
- the caller price stays flat $0.035 — the same price as the Replicate primary, which is the correct product contract (fallback convention: the caller pays the requested listing's price); the leak is the *cost* record, not the caller charge.

## Safe reproduction (deterministic, offline; $0)

1. **RED through the repo's own harness** (`gen.pollinations.ai/test/image/falFallbackMediaModel.test.ts`, the existing `mockFal` + fake-timers queue harness): call `callFalFallbackImage` with `model: "bytedance/seedream-5.0-lite:fal"` and 10 reference images; mock fal's result with `x-fal-billable-units: 11` and unit price $0.0035. On `upstream/main`: the adapter returns **no `providerBilling`** (the receipt is discarded) and `calculateUsageBilling({ servedBy: leg, quotedBy: primary })` yields `cost.totalCost = 0.035` flat — the 10 reference images bill $0. On the fix: `providerBilling: { units: 11, unitCost: 0.0035 }` settles `cost.totalCost = 0.0385`.
2. **Direct registry evidence (read-only)**: rate `{ promptImageTokens: 10, completionImageTokens: 1 }` against `IMAGE_SERVICES["bytedance/seedream-5.0-lite:fal"]` — `convertUsage` logs `Missing conversion rate: … usageType=promptImageTokens amount=10 — billing 0 for this line` and the total is flat $0.035.
3. **Sibling contrast (same file)**: `callFalFlux31Image` (`:184-240`) already settles fal's charge through `falUnitPrice` + `falBillableUnits` → `providerBilling` — the fix is the adoption of the sibling's own established pattern, not a new mechanism.

Live-probe spend **$0** (fully offline through the repo's own harness; no production request made).

## Fix (fork PR #183)

Replace the un-ratable usage-line intent with the repo's established receipt settlement (the `callFalFlux31Image` / `providerPriced` video-leg pattern, 60 lines above in the same file):

- `FalImageFallback.settleFromReceipt: true` on the seedream config (replaces `billsReferenceImages`);
- `callFalFallbackImage` fetches `falUnitPrice(endpoint)` before the job, reads `falBillableUnits(response)` from the queue result, and emits `trackingData.providerBilling = { units, unitCost }`;
- `calculateUsageBilling`'s existing providerBilling path settles the ledger cost at fal's actual charge and **fails closed** (502 via `falBillableUnits`' existing throw) when the receipt is missing — the issue-113/134 convention;
- the caller's price is untouched (the quoted primary's flat sheet still rates `completionImageTokens: 1` at $0.035);
- Klein's documented flat absorb (`image-fallbacks.ts:386-393`) is unchanged — `settleFromReceipt` unset, no pricing lookup, same emission.

**Verification:** RED→GREEN — 3 new tests (receipt-settled edit cost `11 × 0.0035 = 0.0385` vs flat `0.035`; caller price pinned at `0.035`; missing-receipt fail-closed 502 pin); the existing seedream text-path contract test updated to the receipt shape (pricing request first, `providerBilling` on trackingData); `falFallbackMediaModel` **52/52**, full `test/image/` suite **1113/1113** (52 files); `tsc --noEmit` **728 errors byte-identical to unpatched upstream HEAD** (pre-existing drizzle/env typing debt; none from this change).

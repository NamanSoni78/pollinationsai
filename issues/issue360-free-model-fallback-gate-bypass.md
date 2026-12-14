# Issue 360 — Upstream #22304's free-model gates ($0.10 credit floor + shared 5 RPM pool) are both bypassed when a free-catalog model serves as a declared fallback of a zero-priced non-free-catalog listing

- **Severity:** High (within the PR's own scope: both anti-abuse controls it introduces are bypassable by any account with any positive balance — ~1,200× the intended 5 RPM ceiling and no $0.10 floor on free-model serving)
- **Affected:** upstream open PR #22304 "feat: require $0.10 in credit and share 5 RPM across free models" @ head `76d3a2b323` — `gen.pollinations.ai/src/utils/model-rate-limit.ts:26` (`enforceModelRateLimit` entry-candidate exemption), `gen.pollinations.ai/src/utils/generation-access.ts:208-221` (`requireModelAttemptAccess` re-checks only for caller lists), settlement via `gen.pollinations.ai/src/middleware/track.ts` `quotedModel` (non-list requests bill the primary's price).
- **Fix branch:** `solution360-free-model-fallback-gate-bypass` (`5a583e2664`, off the PR head) — fork PR [#421](https://github.com/NamanSoni78/pollinationsai/pull/421) (base `pr22304-base`, a mirror of the PR head, so the diff is exactly the fix).

## Root cause

The PR gates free-model serving with two controls keyed to the *requested*-model path:

1. **The shared 5 RPM pool** (`free-models:{userId}` DO bucket, `FREE_MODEL_RPM = 5`, keyed per **user** so switching keys does not reset it): `enforceModelRateLimit` returns early for every declared-fallback candidate (`!inList && candidate.entry`) on the rationale "A provider fallback serves the original request" — but that rationale is only true when the primary **charged money**. For a zero-priced primary, nothing was paid, no slot was consumed by the primary, and the request is ultimately served *by a free-catalog model at $0* — the exact situation the pool exists to bound.
2. **The $0.10 minimum credit** (`FREE_MODEL_MIN_CREDIT`, enforced via `checkBalance`'s `minimumCredit` → `requireFunds`): `requireModelAttemptAccess` re-runs the per-attempt `checkBalance` **only for caller lists** (`model.requested.includes(",")`), so a non-list fallback candidate is never credit-re-checked against the floor.

Settlement completes the bypass: non-list requests bill the **primary's** price (`track.ts` `quotedModel` returns `request.modelDefinition`), and a zero-priced primary charges **$0.00** for the free model's usage. The wallet hold is never taken either (`reserveAttemptFunds` early-returns on `isFreeModel` quotes), so the 5-concurrent wallet cap never applies.

Containment that does hold (verified, bounds the blast radius): the attack needs `packBalance > 0` (a zero-price `paidOnly` listing admits on any positive paid balance via `bucket-selection.ts`, since `isFreeCatalogModel` excludes `paidOnly` listings from the floor); `staticFallbackRejection` requires all fallback target rates ≤ the primary's (0 ≤ 0 ✓); today's free catalog is 3 small models (qwen3guard-gen-8b text, span-01-lite, d3), bounding immediate provider-cost impact; no official model currently declares a free-catalog fallback.

## Attack (probe-verified offline against the PR head, no network)

1. Register a private proxy listing (private listings need no publish allowlist; prices default to 0; `paidOnly` unconstrained): `paidOnly: true`, all prices 0, `perUserRpm: null`, upstream URL dead, `fallbacks: ["<free-catalog-model>"]`.
2. Call your own `community/<self>/deadproxy`. Middleware `checkBalance` on the primary: cost 0, paidOnly ⇒ `packBalance > 0` — **$0.000001 of paid balance suffices; no $0.10 minimum** (the primary is not free-catalog).
3. Attempt 1 dies on the dead upstream (network failure ⇒ retryable). Attempt 2 = the free model with `entry` set: **the free pool is never consulted** (line 26), **no balance re-check** (generation-access.ts), **no wallet hold** (early-return on free quotes ⇒ no 5-concurrent cap either).
4. Settlement bills the primary ⇒ **$0.00**. Repeat unbounded: the only remaining ceilings are the infra edge limiters (EDGE 600/10s per key, EDGE_IP 1000/10s per IP) ≈ **1,200× the PR's 5 RPM cap**, with **no $0.10 floor** — contradicting the PR's own shipped docs (`models.md`: "Models matching GET /models?free=true require at least $0.10… Free models share 5 requests per minute per account… Switching keys or models does not reset the shared limit" — no fallback carve-out documented). Every future free model inherits the hole.

## Fix

Both gates now key on the same signal — **a declared fallback of a request that set nothing aside serves for free** (`!c.var.walletHold`: the primary was free, so `reserveAttemptFunds` early-returned and no hold exists) — and such serving is gated exactly as a direct ask:

- `model-rate-limit.ts`: the entry-candidate exemption no longer skips free-catalog candidates when no wallet hold exists. A request that **paid** keeps its purchase (hold in place ⇒ exemption holds ⇒ no pool slot), preserving the PR's semantics for every paying request.
- `generation-access.ts`: `requireModelAttemptAccess` re-runs `checkBalance` for a free-catalog entry-candidate when no hold exists, enforcing the $0.10 minimum **before** the pool slot is consumed (402s never burn free slots, matching the PR's own ordering: the middleware's credit check precedes the RPM gate).

Chains are covered level by level: `freeModelAdmitted` marks the request after one successful pool check (primary free → already admitted; multiple free fallbacks → one slot). The middleware's primary admission is untouched, and the paid-primary-with-free-fallback case is pinned unchanged by a control test.

## Verification (RED → GREEN)

- **RED** (pristine PR head): the 4-test offline harness passes **4/4**, proving the hole — ε paid balance refused a direct free request but admitted to the zero-price paidOnly primary; 50 requests through the chain consulted the shared pool **zero** times (`record.names === []`), `freeModelAdmitted` never set, balance re-check traps never hit; settlement billed $0.00.
- **GREEN** (with fix): the probe fails exactly at the hole (3/4 — the FINDING leg's assertions invert: `freeModelAdmitted` now set, the balance-re-check trap now fires). New regression tests in `community-model-rate-limit.test.ts` pin both sides: ε balance → **402 "at least $0.10"** before any slot is consumed; $0.50 credit → five fallback-served requests pass, the sixth → **429 "across all free models"**; a paid purchase keeps serving through a free-catalog fallback past the shared ceiling with no pool consultation.
- **Suites:** community-model-rate-limit **10/10** (8 PR tests + 2 new; RED-verified — the gate test fails on the pristine head), byop-markup **44/44**, community-endpoints **168/168** (fallback-filtered slice also 12/12 during a transient workerd hang; full suite green on retry), `tsc --noEmit` clean, biome clean.

## Dedup

No prior ledger issue covers the #22304 gates (grepped for `22304`, `5 RPM`, `free pool`, `minimum credit`, `$0.10`, `enforceModelRateLimit`, `free-models`, fallback-gate interplay; closest entries — issue 47 cost sheets, issue 95 paid-leg settlement, issue 305 $1-cap subsidy — cover different mechanisms). Sibling rounds' window sweeps stopped below #22290; #22304 was created 2026-12-13 17:26 UTC and first adjudicated by this round's subagent A (with the below-gate ε-priced-listing floor-undercut note); main-agent re-verified RED→GREEN before filing.

## Notes for review

Two hardening legs were considered and deliberately left out: (1) exempting *paid* primaries whose price is ε-but-nonzero is intentionally NOT done — the PR's own test pins "priced models are exempt from the $0.10 floor", and a paid purchase falling back is the PR's documented "fallback serves the original purchase" semantic (below-gate: an ε-priced listing technically undercuts the floor while paying ε per request — a product-policy question, not a gate bypass); (2) a distinct-`quotedBy` settlement change (billing the free model's own price) would alter the PR's non-list quoting semantics and is out of scope. The one-signal fix (`!c.var.walletHold`) closes the $0.00 serving path exactly, leaves paying requests untouched, and adds no pricing computation to the gate path.

## Addendum — 2026-12-14 (round 170, session web-fabbafb3): RESOLVED UPSTREAM — the landed #22304 iteration closes this vector; fork PR #421 superseded

**Verdict (re-verified first-hand at upstream HEAD `f211b184ad`):** the pool-bypass vector of this issue is **closed by upstream's own final iteration** of #22304 (commit `56b64f2981`), which changed the gate predicate rather than adding ours:

- `shared/registry/registry.ts:711-715` — `isFreeModel = !definition.billing && all rate-sheet rates === 0`, with **no `paidOnly`/balance-type exclusion** (the PR-head `isFreeCatalogModel` exclusion this issue exploited was dropped upstream: "fix: share zero-price limits regardless of balance type"). A zero-priced `paidOnly` listing **is** `isFreeModel` at HEAD.
- `gen.pollinations.ai/src/utils/model-rate-limit.ts:26-38` — the **primary** attempt itself consults the shared `free-models:{userId}` pool and sets `freeModelAdmitted`; the free-catalog fallback candidate then returns early at the `freeModelAdmitted` check: **exactly one slot per chain request**, same as a direct ask.
- The `$0.10`-floor leg targets a control upstream **removed** (no `FREE_MODEL_MIN_CREDIT`/`minimumCredit` anywhere at HEAD; docs now read "positive Quest or paid balance").

**Regression probe at HEAD (deterministic, zero network):** reproducing this issue's exact chain (zero-price `paidOnly` dead primary + free-catalog `entry` fallback) through `withModelFallback` + `enforceModelRateLimit` against the live `CommunityModelRateLimiter` DO → 20 chains admitted, the DO recorded exactly 20 admissions, the 21st → **429 "20 requests per minute across all free models"**. This issue's RED probe (50 requests, zero pool consultations) no longer reproduces.

**Fork PR #421** (base `pr22304-base`, the PR-head mirror): superseded — [comment posted with this evidence](https://github.com/NamanSoni78/pollinationsai/pull/421#issuecomment-7704897035) recommending closure; left open for the owner's decision per concurrency discipline (no sibling PR closed by this session). The analysis in this MD stands as the record.

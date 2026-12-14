# Issue: Refund-blind quest gates — refunded purchases permanently mint top-up and referral quest Pollen

- **Severity:** High (monetary integrity: $0-cost quest Pollen farming per fresh account; $2 per referred account; $5/$50 top-up quests)
- **Affected (upstream HEAD `95915e5`, 2026-12-12):**
  - `enter.pollinations.ai/src/services/quests/groups/github-contributions.ts:900-916` (`pollenBoughtSql` — no refund term)
  - `enter.pollinations.ai/src/services/quests/groups/account-setup.ts:206-224` (launch-scoped top-up sums — no refund term) and `:297-308` (`top_up_since_launch` pays on row existence, no amount check)
  - `enter.pollinations.ai/src/routes/stripe-webhooks.ts` (refund events analytics-only)
- **Fix branch:** `solution352-refund-blind-quest-gates` (`d5fbe49`, off upstream `main` `95915e5`; **rebased 2026-12-14 to `76a1418`, off `fork/main` `9978710` after the branch/outfitting style sync made the PR `dirty`**) — fork PR [#413](https://github.com/NamanSoni78/pollinationsai/pull/413) — **MERGED into `fork/main` as `94412050c` (2026-12-14)**. Re-verified after the rebase: `refund-quest-gates` 10/10, `quests` + `stripe-webhooks` 60/60, `referral` 27/27, `promo-codes`/`stripe-webhooks-hardening`/`stripe-fraud-score` 18/18; `tsc --noEmit` clean for all touched files (the 204 frontend-component diagnostics pre-exist on the base).
- **Dedup:** issue #23 covers refunds never reversing `pack_balance` (its fix, PR #27, was merged 2026-12-07 but its code is absent from the current `fork/main` tree and was never adopted upstream) — this issue is the **quest-gate half** that issue #23's fix does not close: the gates that decide who "topped up" stay refund-blind even with a balance reversal. Issue #208 covers API-key signup-attribution hijack (different vector). Quest-family issues #9/#18/#27/#103/#116/#174/#197 (OAuth state replay, standings scan, PR payout re-arm, Discord dedup) do not touch refunds or the bought sums.

## Root cause

Every quest gate that decides who "topped up" sums the credit ledger with no refund term:

1. `pollenBoughtSql` = `stripe_checkout_credits.pollen_credited` + paid `stripe_auto_top_up_attempt.amount_usd` + `polar_checkout_credits.pollen_credited`. It gates the **`invite_friends` referral quest ($2 per referred account)** via `referrals.ts` (`pollenBoughtSql(u.id) > 2`) and the Honey Census.
2. The launch-scoped sums in `account-setup.ts` gate **`top_up_since_launch` ($5)** and **`top_up_100_since_launch` ($50)** — and `top_up_since_launch` proposes its reward whenever *any* launch-scoped credit row exists, with no amount comparison at all.
3. `refund.created` / `refund.updated` / `refund.failed` are analytics-only (a Tinybird event; zero D1 writes), and no code path anywhere adjusts the credit ledger for money Stripe returned.

The referral's anti-self-referral control does not stop the chain: the `stripe_card_fingerprint_attempt` join only matches cards **the referrer** has used, so a referrer with no card history can never match any buyer's card, and referred accounts may share one card among themselves.

## Exploit (arithmetic)

- **Solo buyer:** buy the $5 pack → `top_up_since_launch` pays $5 quest Pollen → request the Stripe refund → pack Pollen stays (issue #23) and the $5 quest reward stays, and the gate stays qualified forever. Net: **$0 spent, $5 minted** per fresh account; the $100 pack variant mints the **$50** `top_up_100` reward at $0.
- **Referral loop:** share your invite link (`?ref=<githubId>` → `referred_by` binds at the referred account's signup); a fresh account created through it buys the $5 pack with any card → the referrer earns **$2** (`invite_friends` is repeatable, keyed `quest:invite_friends:user:<referred id>`) and the buyer earns $5; refund → nothing reverses and nothing disqualifies; repeat per fresh account → **$2 per account, unbounded, into one wallet**.

## Safe verification (non-destructive)

- **RED control on pristine upstream `main` (`95915e5`):** an end-to-end integration test through the **real webhook route** (signed `refund.created`, mocked Stripe API, real D1 with migrations) and the **real quest checker**: a fully refunded $5 purchase still pays **both** the referrer's `invite_friends` ($2) and the buyer's `top_up_since_launch` ($5). The control passing **is** the bug. Not live-tested with real money — triggering production refunds is outside the non-destructive envelope (same scope choice as issue #23).
- **GREEN on the fix branch (`d5fbe49`):** 10 new tests (`test/refund-quest-gates.test.ts`) — full refund stops the referrer payout; the no-refund control still pays; a partial refund scales to the pack credit ($5 × 274/548 = $2.50) with threshold behavior pinned; stacked partials clamp at the credited amount; a duplicate webhook delivery nets once (refund-id PK); the metadata-only fallback nets raw USD; top-up quests stop paying fully refunded $5 and $100 purchases; net-positive purchases still pay; a pre-launch refund does not eat the post-launch sum.
- Regressions: `quests` 59/59, `integration/stripe` 101/101, `referral` 27/27; `tsc --noEmit` clean for all touched files (frontend `@pollinations/ui` baseline errors pre-exist on `main`).

## Fix

`refund.created`/`refund.updated` with `status === "succeeded"` now resolves the pack checkout behind the refunded PaymentIntent (`checkout.sessions.list({ payment_intent })`; metadata fallback) and records the **credit-share** of the refunded cents (service fee excluded) into the new `stripe_refund_totals` table — one row per refund id (redelivery-idempotent), clamped per session so stacked partials cannot over-net. `pollenBoughtSql` and the launch-scoped top-up sums subtract recorded refunds (launch-scoped for the top-up quests), and `top_up_since_launch` now requires a net-positive total. Migration `0100_stripe_refund_totals.sql`.

**Known limitations (deliberate):** refunds of auto top-up invoices net only when the refund carries `metadata.userId` (invoice→PaymentIntent resolution is a follow-up; `first_auto_top_up` $20 remains refund-blind); already-claimed rewards are not clawed back (forward-looking gate fix, mirroring issue #23's scope); composes with any future `pack_balance` reversal.

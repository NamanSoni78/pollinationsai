# Issue 197 — Unlimited Discord quest reward farming into a single wallet via `proposal.idempotencyKey` filter bypass

- **Severity:** High (direct financial/billing integrity: repeatable claiming of non-repeatable Discord quest rewards into a single Pollinations wallet)
- **Affected (HEAD `b2595be`):**
  - `enter.pollinations.ai/src/services/quest-checker.ts:59-76`
  - `enter.pollinations.ai/src/services/quests/groups/discord-community.ts:95-108`
  - `shared/db/better-auth.ts:623-648`
- **Fix branch:** `solution197-discord-quest-per-user-dedup` (`f065b0d`, off `origin/main` `b2595be`) — fork PR [#224](https://github.com/NamanSoni78/pollinationsai/pull/224)
- **Dedup:** Checked `issues/` through #194; prior Discord/quest entries (#9, #18, #27, #103, #116, #174) cover OAuth state replay, Discord bot key spend, standings full-scan, and PR payout re-arm — none cover `quest-checker.ts` bypassing `earned` for non-repeatable Discord quests.

## Root cause

`checkQuestsForUser` (`enter.pollinations.ai/src/services/quest-checker.ts:59-76`) builds `earned` (the set of `questId`s already rewarded to `user.id`) to ensure each Pollinations account earns every `perUser` quest at most once, but lines 71-76 filter proposals with:

```ts
proposal.idempotencyKey ||
proposal.quest.scope === "once" ||
!earned.has(proposal.quest.id)
```

In `discord-community.ts:101-107`, the non-repeatable `perUser` quests `join_discord` ($1), `discord_level_10` ($2), and `discord_level_20` ($5) set `idempotencyKey: "quest:${quest.id}:discord:${member.discordId}"`. Because `proposal.idempotencyKey` is truthy, `!earned.has(proposal.quest.id)` is bypassed. Since Discord accounts can be unlinked and relinked and `rewards` only enforces `UNIQUE(idempotency_key)`, linking another Discord account lets a single Pollinations account earn and claim those quests repeatedly into the same wallet.

## Safe offline verification ($0 live spend)

Verified via isolated Node 22 unit test (`test_197.ts`) against `enter.pollinations.ai/src/services/quest-checker.ts` and repo-wide grep of all `idempotencyKey` and `repeatable` quest definitions:
- Confirmed only two quest groups set `idempotencyKey`: `referrals.ts` (`invite_friends`, which sets `repeatable: true`) and `discord-community.ts` (3 non-repeatable quests).
- **RED on pristine `b2595be`:** `join_discord` proposal with `idempotencyKey: "quest:join_discord:discord:D2"` passes the filter even when `earned.has("join_discord")` is `true`.
- **GREEN on `solution197-discord-quest-per-user-dedup` (`f065b0d`):** non-repeatable `join_discord` is rejected when already in `earned`, while repeatable `invite_friends` continues to pass.

## Fix

In `enter.pollinations.ai/src/services/quest-checker.ts:73`, gate the per-account `earned` bypass on `proposal.quest.repeatable` instead of `proposal.idempotencyKey`.

## Safe live PoC protocol (test account, $0 Tier A / $1 Tier B — added 2026-12-12)

Re-verified still live on upstream HEAD `15c191d` (filter unchanged at `quest-checker.ts:67`). The full protocol ships in the bounty bundle as `issue197-safe-poc/POC-197-discord-quest-per-user-dedup-LIVE-SAFE.md` + read-only capture script `poc197_observe.sh`. Summary:

- **Actors:** own test account (dashboard session), Discord D1 (guild member), second Discord D2 that joins `discord.gg/k9F7SyTgqn`. All steps on the test account only.
- **Tier A ($0, recommended):** link D1 → open `/quests` (auto-check) → one `join_discord` reward row recorded (leave unclaimed) → Disconnect Discord → link D2 → reopen `/quests` (>60 s throttle) → **second `join_discord` reward row appears for the same account** (`GET /api/account/quests/rewards`, two rows, distinct ids/`earnedAt`, `pollenAmount: 1`). STOP. No claim = no balance movement (`claimReward` is the only crediting path).
- **Tier B (optional, $1):** claim only the duplicate once; report its reward id for reversal.
- **Observation endpoints:** `GET /api/account/key` (introspection, no grant needed — verified live: key valid, `questPollenOnly`, budget ≈1.889), `GET /api/account/quests` and `GET /api/account/quests/rewards` (read-only; bounty key needs the `account:usage` grant — the 403 response supplies the platform grant URL; verified live). `POST /api/account/quests/check` and `/claim` are dashboard-session-only by design (API keys get 403), so those steps run in the browser.
- **Impact arithmetic for the report:** $1 per free Discord account minimum; $8 max per account with Arcane level 10+20 roles (1+2+5); unbounded into one wallet.
- **Safety:** single cycle, no farming loop, evidence = recorded rows + JSON captures; reversal = delete unclaimed row / reverse the single Tier B claim by reward id.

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

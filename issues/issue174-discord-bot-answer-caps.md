# Issue 174 — CatGPT and Opposite-Prompt bill every mention from every Discord user on the shared org key with no per-user cap: the org's own polli bot (same directory) already encodes the 10-answers-an-hour control, so its two live sibling bots are an oversight — an attacker drains the key from any server or DM, invisibly to the community channel

- **Severity:** Medium (High if the sops-encrypted `TEXT_POLLINATIONS_TOKEN` has no budget cap — the budget is not verifiable from the repo)
- **Affected (upstream main `0d171a842b`, both bots live on the production `discord-bots-azure` sandbox per the family README's deployment section):** `apps/discord-bots/catgpt/bot.ts:149-175` —
  ```ts
  async function handleMessage(msg: Message, client: Client): Promise<void> {
      if (msg.author.bot) return;
      if (processing.has(msg.id)) return;              // per-message dedup only
      …
      if (!client.user || !msg.mentions.users.has(client.user.id)) return;
      const question = msg.content.replace(/<@!?\d+>/g, "").trim();
      if (!question || question.startsWith("!")) return;
      log(`Question from ${msg.author.username}: …`);   // ← straight into the paid path
  ```
  - every accepted mention costs **one vision text call + up to three 1024×1024 image generations** with a 2-retry loop (`generateCatReply` → `buildImageUrl` → `fetchImage`, `model=openai/gpt-image-2.5-sunburst, quality=medium`), all billed to the single shared org key `TEXT_POLLINATIONS_TOKEN`;
  - **no channelId/guild check** — the bot answers in any server it is in or any DM (a user who can see the bot can pull it into a private server via an OAuth invite built from its client id);
  - **no per-user cap** of any kind: the only gates are the bot-author filter, the per-message-id dedup and the mention requirement;
  - `catchUpUnanswered` (`bot.ts:199-231`) re-processes up to 5 unanswered messages **on every restart** (the sandbox cron restarts the bot within a minute per the run script) — crash-loop re-spend;
  - the identical pattern in `apps/discord-bots/opposite-prompt/bot.ts:125-178` (mention gate at `:132`, one text call + one image generation per accepted mention, same shared key, no caps).
- **The org's own bar, one directory over — `apps/discord-bots/polli/bot.js:27-29`:**
  ```js
  // Each answer costs a model run plus tool calls; cap how many one person gets.
  const ANSWERS_PER_HOUR = 10;
  const allowed = hourlyLimit(ANSWERS_PER_HOUR);
  ```
  applied at `bot.js:154` (`if (!allowed(message.author.id))` → in-chat refusal). CatGPT and Opposite-Prompt have no equivalent — the omission is an oversight, not a design choice.
- **Fix branch:** `solution174-discord-bot-answer-caps` (`c24d9a4bd7`, off upstream main `0d171a842b`) — fork PR [#196](https://github.com/NamanSoni78/pollinationsai/pull/196) (base `main`; upstream PR creation remains 403, standing since round 5)
- **Dedup / lineage:** the registry has no Discord-bot entry at all — prior bot-surface work covered the polli scraper SSRF (11), community monitor permissions (12) and the #21675 computer receipt (168); rate-limit entries are platform-side (121 floret gateway IP rate limit, 147 agent-run token bucket). Nothing covers the bots' mention-triggered spend. Exact-id grep across issues 1–173: clean.

## Root cause

CatGPT and Opposite-Prompt were written to the mention-gate only; polli — built later on the same sandbox with the same key and the same "each answer costs a model run" reality — added `hourlyLimit` and the in-code rationale. The two older bots were never retrofitted. Because the bots run from the sandbox with a single shared token and answer in any channel they are mentioned in, the marginal attacker is any Discord user, and the cost is invisible to the operator (no per-user metering exists on the bots either — the refusal message is also the operator's only way to see the cap working).

## Impact

- any Discord user who can see the bot drains the org key: invite it to a private server (or DM it), mention it continuously — each mention is a vision call plus 1–3 paid image generations with a 2-retry loop; only Discord's own message-rate limits bound the spend;
- the restart catch-up loop re-bills up to 5 unanswered messages every sandbox restart — a `kill`/crash loop converts to automatic re-spend without any attacker present;
- the community channel (the intended audience) never sees the private-server/DM drain.

## Safe reproduction (deterministic, offline; $0)

A stubbed harness (`apps/discord-bots/test-harness/`) imports the **real `bot.ts`** with Node loader hooks (`module.register`) replacing `discord.js`, `axios` and `dotenv/config` with local stubs (the Client stub records its instance; the axios stub counts text/image calls; `serveInteractions` is stubbed) — then emits 11 `messageCreate` mentions from one fake author:

1. **RED on main:** 11 mentions from `user-1` produce **11 vision text calls + 11 image generations** (counted at the stubs) — every mention spends the org key; no refusal exists.
2. **GREEN with the fix:** 10 answered, the **11th refused in-chat with zero provider calls**; a second user's mention is unaffected.
3. `rate-limit.test.js` (unit, node:test) pins the window semantics: 10-in-any-rolling-hour per id, ids independent, hour rollover.

Live-probe spend **$0** (fully offline; the bots' own sandbox key is never touched).

## Fix (fork PR #196 — polli's own control, wired into both bots)

- `apps/discord-bots/rate-limit.js` — polli's `hourlyLimit` extracted to a shared module (rolling 60-minute window, ids independent), with the org's rationale comment;
- both bots: `const allowed = hourlyLimit(10)` applied **after** the mention gate and `!`-prefix escape (i.e. at the last free step), refusing with an in-chat message mirroring polli's own refusal shape (`"You've reached CatGPT's limit of 10 replies an hour. Try again a bit later."`) — the caller sees the cap, everyone else's service is unchanged; dedup, catch-up and retry logic untouched.

**Verification:** RED→GREEN as above (2/2 wiring tests per bot, 2/2 rate-limit units); polli's own `context.test.js` regression **11/11** (the control's provenance stays working); biome baseline on the two bot files unchanged (11 pre-existing findings; none from the added lines). Note: the deployed bots run from the sandbox prep directory (`/home/user/discord-bots-prep.c9jeZgvx/`, per the family README) — the patch is the in-repo source of truth; redeploy the two bots from it.

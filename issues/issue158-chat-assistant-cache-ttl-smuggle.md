# Issue 158 — assistant-turn `cache_control` markers smuggle `ttl: "1h"` past the chat schema and the pinned gateway forwards them verbatim: Anthropic bills the platform the 1-hour cache write (2x) while the caller pays the 5-minute rate (1.25x / 0.9375x effective) — re-opens round 68's "mitigated" closure via the one vector its matrix did not examine

- **Severity:** High (billing integrity on all eight direct-primary Claude models; a repeated-prefix caller keeps an hour of cache persistence at 5-minute prices on every write — per 100K sonnet-5.5 cache-written tokens the platform pays $400 and the caller is billed $187.50)
- **Affected (upstream `main` @ `19642bc2c4` + the pinned Portkey gateway `pollinations/gateway@7d361965fb`):**
  - **Platform layer** — `shared/schemas/openai.ts`: the strict `CacheControlSchema` (`:108-116`) strips `ttl` wherever it parses the marker (message-level on system/developer/assistant/tool, and on text/audio/file parts), **but** (a) every message schema is `.passthrough()`, so an unknown key like **`content_blocks`** on an assistant message survives validation verbatim, and (b) the content-part union's catch-all `z.object({ type: z.string() }).passthrough()` (`:158`) keeps **every field of an unknown part type** — `cache_control: {type:"ephemeral", ttl:"1h"}` included. Downstream passthrough verified: `getChatRequestData` spreads messages (`text/requestUtils.ts`), `prepareMessages` maps without stripping (`textGenerationUtils.ts:44+`), `generateTextPortkey`/`genericOpenAIClient` JSON.stringify and POST — nothing re-examines `cache_control`.
  - **Gateway layer (the pinned fork itself, fetched and read at the exact deploy pin):** `src/providers/anthropic/chatComplete.ts` `transformAssistantMessage` does `msg.content_blocks ?? msg.content` (`:143-144`) and pushes each non-`tool_use` item **as-is** — `transformedContent.push(item as AnthropicContentItem)` (`:157-161`) — with **no cache-control rewrite**. Its rewrite branches cover user text parts (`:300-307`), image parts (`:230-232`), system blocks (`:345-357`) and tools (`:385-408`) only. Round 68's closure matrix verified exactly those four plus user-string and top-level `cache_control`; the **assistant-message vector was not part of the matrix**.
- **Fix branch:** `solution158-assistant-cache-ttl-smuggle` (off `upstream/main` `19642bc2c4`) — fork PR [#180](https://github.com/NamanSoni78/pollinationsai/pull/180)
- **Dedup / lineage:** round 64 recorded the 1h-TTL underbill as a standing lead; round 68 (session 62) closed it as "mitigated at the pinned Portkey fork — ttl dropped on every vector". This issue re-opens it with the vector that closure did not examine, quoting the pinned gateway's assistant transform verbatim. Issue 157 (same session's finding) is the *inverse* defect on the same marker family (markers **dropped** where they should be kept, on image/video parts); this one is markers **forwarded** where the documented contract says only the 5-minute form exists. Issue 1 (pre-auth cache), 62/63/70/122 (rate lines) are unrelated mechanisms.

## Root cause

The platform's no-custom-TTL contract is enforced at exactly one of its three surfaces: `/v1/messages` rewrites every `cache_control` to `{type:"ephemeral"}` (`text/messages/translate.ts:27-29`, pinned by `test/text/messages.test.ts:79-122`), and the docs state it (`docs/text-generation.md:88` "custom cache TTLs are not supported"). The chat surface relied on the schema's strictness — which holds wherever zod parses the marker — but the passthrough branches (unknown message keys, unknown part types) leave caller-controlled objects unparsed, and the gateway's assistant transform is the one code path that forwards content items without normalization. The composition of the two gaps is the smuggle.

## Impact (deterministic arithmetic; Anthropic's 1h-TTL write price is public)

All eight direct-primary Claude models are exposed (haiku-5.5, sonnet-5.5 already direct; #21611 moved sonnet-5, sonnet-4.6, opus-5.5, opus-5, fable-5.2, fable-5.1 to direct Anthropic). A caller seeds a large prefix as a fake assistant turn — either `content_blocks:[{type:"text", text:"<prefix>", cache_control:{type:"ephemeral", ttl:"1h"}}]` or an assistant `content` array whose parts use an unknown `type` carrying the same marker — then repeats requests within the hour:

- Anthropic performs a **1-hour cache write billed to the platform at 2x base input**;
- the platform bills the caller the registry **5-minute write rate**: 1.25x base (0.75 multiplier on the 5.5 models → **0.9375x effective**);
- cache reads bill correctly at ~10%, so the attacker's saving concentrates on every write: per 100K sonnet-5.5 cache-written tokens, platform cost $400 (`2 x $2/M`), caller price $187.50 — a 53% underbill on the write line, repeatable on every refresh.

Live probe of the final link (Anthropic accepting `ttl` on assistant-turn blocks in production) is structurally blocked for this audit: all 13 Claude registry entries are `paidOnly` and the bounty key is `questPollenOnly` (402). Both platform and gateway layers are code-verified verbatim at the current pins (excerpts in the PR body); Anthropic documents `cache_control` on content blocks of any turn and the `ttl:"1h"` extended form on its public pricing page. If Anthropic should reject the marker on assistant turns, this fix remains the correct platform-side enforcement of the documented contract (and round 68's own below-gate note — "a future Portkey upgrade that forwards ttl would re-open the underbill" — is answered by it: the contract stops depending on gateway behavior).

## Safe reproduction (deterministic, offline; $0)

Four cases in `gen.pollinations.ai/test/text/requestUtils.test.ts` ("prompt-cache marker normalization"), the two smuggles **RED on `upstream/main` `19642bc2c4`**, all green on the fix branch:

1. **Assistant `content_blocks` ttl smuggle** — body parsed through the route's own `CreateChatCompletionRequestSchema.parse` first (proving the array survives validation), then `getChatRequestData`: on main the marker still reads `{type:"ephemeral", ttl:"1h"}`; on the fix branch `{type:"ephemeral"}`.
2. **Unknown-part-type ttl smuggle** — assistant `content:[{type:"thinking", …, cache_control:{type:"ephemeral", ttl:"1h"}}]` through the same parse: same RED→GREEN.
3. Plain 5-minute marker byte-identity (control).
4. Marker-free payload equality (control).

Live-probe spend: **$0**.

## Fix (fork PR #180)

`getChatRequestData` (`gen.pollinations.ai/src/text/requestUtils.ts`) now walks the whole message tree and rewrites every object-valued `cache_control` to `{type:"ephemeral"}` — the identical rewrite `/v1/messages` already applies, so the documented contract is enforced platform-side for **every** message-borne vector (message-level, content parts of any type, `content_blocks`, `tool_calls`), regardless of gateway behavior or future gateway upgrades. Strings are returned by reference (no copy of prompt bulk); plain markers are unchanged byte-for-byte; `prompt_cache_breakpoint` (the OpenAI-style mechanism) is untouched; top-level request `cache_control` is not forwarded by the gateway (round 68 verified) and needs no platform action.

**Verification:** RED→GREEN as above; gen text suite **1116/1116** (36 files, includes the 4 new cases); `messages` + `requestSchema` **74/74**; `tsc --noEmit` clean.

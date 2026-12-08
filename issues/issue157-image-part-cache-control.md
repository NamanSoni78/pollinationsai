# Issue 157 — the chat request schema silently strips `cache_control` from `image_url` and `video_url` content parts: image/video prompt-cache prefixes are never written, so documented caching (~10% repeat rate) silently fails for Claude Code screenshots and every vision client on both entry paths

- **Severity:** Medium (user-facing billing-fairness / correctness: a documented platform feature — content-block prompt caching — is silently disabled for image and video blocks; repeat requests re-bill those tokens at the full input rate instead of the ~10% cache-read rate. No security impact, no platform undercharge — the user pays **more** than the documented contract.)
- **Affected (upstream `main` @ `19642bc2c4`):** `shared/schemas/openai.ts` — `ChatCompletionRequestMessageContentPartImageSchema` (`:85-93` pre-fix) and `ChatCompletionRequestMessageContentPartVideoSchema` (`:95-103` pre-fix) are plain `z.object`s that declare **no** `cache_control` (image) and neither `cache_control` nor `prompt_cache_breakpoint` (video), so zod's strip semantics delete those fields. Their siblings — text (`:130-135`), audio (`:137-146`), file (`:148-160`) — all declare both markers. The drop hits **both** entry paths:
  - **`/v1/chat/completions`:** an `image_url` part sent with `cache_control` is re-serialized without it.
  - **`/v1/messages`:** `gen.pollinations.ai/src/text/messages/translate.ts:31-37` (`imagePart()`) faithfully emits `{type:"image_url", image_url:{url}, ...cacheControl(block)}`, but the translated request is dispatched into the chat route (`src/routes/messages.ts:180-188`) whose `validator("json", CreateChatCompletionRequestSchema)` re-parses it — and strips the marker. Each layer is individually correct (the translation suite pins image/file `cache_control` preservation at `test/text/messages.test.ts:79-122, 375-401`); only the composition drops it, which is why the per-layer tests never caught it.
- **Fix branch:** `solution157-image-part-cache-control` (`a8bf00d7f1`, off `upstream/main` `19642bc2c4`) — fork PR [#179](https://github.com/NamanSoni78/pollinationsai/pull/179) (upstream PR blocked by the token's `pull_requests:read` scope, per the standing convention; renumbered from `solution153-…`/PR #178 after concurrent sessions claimed indices 153–156 — see WORKLOG round 68)
- **Dedup:** no filed issue covers part-level cache markers. The cache-family registry entries are different root causes: issue 1 (pre-auth identity-blind cache), issue 40 (error completion poisoning), issue 62 (claude-5.5 cache-**read** rate), issue 63 (cache-write failure bills then 503s), issue 70 (gemma cached input billed zero), issue 71 (content-filter refusal companion), issue 122 (qwen3.8 cache-write rate line). The round-64 standing lead "1-hour `cache_control` TTL underbill" is a different mechanism (ttl forwarding) and was **closed as mitigated** this round (see WORKLOG round 68 — the pinned Portkey fork drops `ttl` on every vector; the platform-side passthrough gaps are recorded there as below-gate hardening).

## Root cause

The schema file grew part-type declarations incrementally: text parts gained `cache_control` + `prompt_cache_breakpoint`, then audio and file parts mirrored them, but the image part (which predates the marker family) only ever gained `prompt_cache_breakpoint`, and the video part (added later) gained neither. Every part schema is a **strict** `z.object` (unknown keys stripped, not rejected), so a client sending the documented marker on an image or video part gets a silent, lossless-looking 200 — the marker simply vanishes before the request reaches the provider transforms.

The platform docs make the contract explicit (`gen.pollinations.ai/src/docs/text-generation.md`):

- `:154` — "Mark the end of the static prefix with `cache_control` **on a content block** (not on the message)" — no image/video exclusion.
- `:88` — `/v1/messages` "`cache_control` uses the same provider support as Chat Completions".
- `:90` — "**Claude Code sends `cache_control` automatically**".
- `:177` — Claude "hits bill at 10% of input".

Claude Code places its cache marker on the **final content block** of the prefix — in screenshot-driven sessions (the workflow `translate.ts:285-307` explicitly special-cases: "Claude Code keeps every image it reads"), that block is usually the image. With the marker stripped, no cache write happens for the whole prefix: `usage.cache_creation_input_tokens` misses the image, and every subsequent turn re-bills it at the full input rate.

## Impact (deterministic; per Anthropic's public vision-token accounting)

A Claude-vision image is ~1,024–1,600 input tokens. On `anthropic/claude-sonnet-4.6` ($3/M input, 10% cache reads): each repeat of an image-bearing prefix pays ~$0.003–0.005 at full rate vs ~$0.0003–0.0005 cached — a ~10× overcharge on the image line versus the documented behavior, silently, on every vision iteration loop (Claude Code screenshot sessions being the canonical case). The platform itself loses nothing (it bills the uncached rate it also pays), which is why this is filed as user-fairness/correctness (Medium), not platform revenue.

Secondary effect: `video_url` parts also drop `prompt_cache_breakpoint`, so the Responses-adapted explicit-breakpoint caching documented at `text-generation.md:181` cannot be placed on video parts either.

## Safe reproduction (deterministic, offline; $0)

Two regression tests, both **RED on `upstream/main` `19642bc2c4`** and GREEN on the fix branch:

1. **Schema-level** (`gen.pollinations.ai/test/text/requestSchema.test.ts`, "preserves cache_control on image and video content parts"): `CreateChatCompletionRequestSchema.parse` of a user message with an `image_url` part carrying `cache_control:{type:"ephemeral"}` and a `video_url` part carrying `cache_control` + `prompt_cache_breakpoint:{mode:"explicit"}` — on main, the parsed parts have **no** `cache_control` (assertion failure: `expected { type: 'image_url', … } to match object { type: 'image_url', cache_control: … }`).
2. **End-to-end composition** (`gen.pollinations.ai/test/text/messages.test.ts`, "keeps cache_control on image blocks through chat-route re-validation"): an Anthropic-format `/v1/messages` request with a base64 image block + `cache_control` is run through `messagesToChatRequest(...)` and the output re-parsed with `CreateChatCompletionRequestSchema.parse(...)` — exactly the dispatch in `src/routes/messages.ts:180-188`. On main the re-validated image part loses the marker; on the fix branch it survives as `{type:"image_url", image_url:{url:"data:image/png;base64,aGk="}, cache_control:{type:"ephemeral"}}`.

No live probes were needed (the drop is a pure schema-parse fact); live-probe spend this round: **$0** (key balance 1.889 pollen, checked, untouched).

## Fix (fork PR #179, one commit `a8bf00d7f1`)

Declare the marker fields on the two missing part schemas, matching their siblings exactly (same `CacheControlSchema`/`PromptCacheBreakpointSchema` objects, so the OpenAPI `$ref` stays shared):

- `ChatCompletionRequestMessageContentPartImageSchema`: **+ `cache_control: CacheControlSchema`** (it already had `prompt_cache_breakpoint`)
- `ChatCompletionRequestMessageContentPartVideoSchema`: **+ `cache_control: CacheControlSchema`, + `prompt_cache_breakpoint: PromptCacheBreakpointSchema`**
- `CacheControlSchema` declaration moved above its first use (pure move; it now sits with the other marker schemas before the part schemas).

Strictly additive: requests without the markers parse identically; requests with them now keep them.

**Verification:** RED→GREEN as above; full `gen` text suite **1114/1114** (36 files); adjacent schema consumers **238/238** (`openapi-json`, `static-provider-fallbacks`, `wallet-holds`, `text-cache`); `tsc --noEmit` clean.

**Downstream behavior with the fix (traced against the pinned Portkey fork `pollinations/gateway@7d361965fb`, v1.15.2 base, per `gen.pollinations.ai/scripts/deploy-portkey.sh`):** part-level `cache_control` is mapped to `{type:"ephemeral"}` on the Anthropic image block (`src/providers/anthropic/chatComplete.ts:230-231, 304-305`) — the ttl-less 5-minute marker, consistent with the documented "custom cache TTLs are not supported". Fireworks-hosted models keep stripping part-level markers (`src/text/availableModels.ts:73-89`, unchanged); the Gemini/Nova and Responses-adapted translations now receive image/video markers like text ones.

## Notes

- The translation layer was already correct — `messages.test.ts:375-401` even pins a **file** part keeping `cache_control` through translation; the miss was only ever the chat schema's part union, which is why this survived 64 audit rounds: every layer has green tests in isolation.
- Upstream adoption: the token cannot open PRs on `pollinations/pollinations` (`pull_requests:read`); fork PR #179 carries the one-commit fix off current `upstream/main`, so it applies cleanly or can be lifted commit-by-commit.

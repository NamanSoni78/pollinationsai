# Issue 363 — Decisions `state` media URIs are forwarded verbatim to the provider without `validateUserMediaUrl` (SSRF-by-proxy; the #22194 gate's missed field)

- **Severity:** High (issue-16 class precedent: SSRF-by-proxy **with a result oracle** — platform-billed, platform-triggered requests direct the provider to fetch attacker-chosen destinations; same severity assigned to the 3D image-URL leg that issue 16 fixed via solution16)
- **Affected:** upstream `main` @ `f211b184ad` — `gen.pollinations.ai/src/text/systemOneClient.ts:72-112` (`geminiInput()` maps every `image_url`/`video_url` part of the request `state` to `{type:"image"|"video", uri:<raw>}` and serializes it into the POST body to `generativelanguage.googleapis.com/v1beta/decisions` with no URL check — pristine line 111 `return { type, uri: url };`), `:222-235` (questions[].instructions/criteria embedded media run through the same `content` builder), `:578-607` (`callSystemOne` — the `/v1/chat/completions` adapter leg for gemini system-one models parses the last user message and funnels it through the same `requestDecision`/`geminiInput` path), native route `gen.pollinations.ai/src/text/decisions/handler.ts` (`POST /alpha/decisions`), and `shared/schemas/decisions.ts:19-23,97-110` (`DecisionContentSchema = z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())])` — the `state` field accepts arbitrary content, no URI policy).
- **Fix branch:** `solution363-decision-state-media-url-policy` (`f0bf0e68e9`, off upstream/main `f211b184ad`) — fork PR [#425](https://github.com/NamanSoni78/pollinationsai/pull/425) (MERGED into fork/main, merge SHA `0d81002e047d51b97699c2d7b222dd8b1759f86e`; upstream PR creation remains blocked by the token's scope — standing protocol).

## Root cause

The gemini-protocol leg of `requestDecision` (`systemOneClient.ts:448+`) builds its upstream body via `toTypedDecisionRequest(request, "gemini")` → `geminiInput()`: an openai-style `image_url`/`video_url` state part becomes `{type, uri}` where `uri` is the **user's raw string**. `data:` URIs are split into inline base64 bytes (the `/^data:([^;,]+);base64,/` branch), but every other URL passes **unchecked** into the POST to `generativelanguage.googleapis.com/v1beta/decisions` — and Google fetches `uri` parts server-side from its own network. Three legs funnel through this one builder:

1. the native `POST /alpha/decisions` route (`decisions/handler.ts` posts `{state, questions}` straight into `requestDecision`);
2. `questions[].instructions` / `criteria` embedded media (`:222-235` — the same `content()` mapping wraps question media with `geminiInput`); and
3. the chat adapter (`callSystemOne`, reached from `generateTextPortkey.ts:115` for `/v1/chat/completions` on gemini system-one models, where the last user message JSON-stringifies the native decisions request).

`shared/schemas/decisions.ts` accepts arbitrary `state` (union of string / record of unknown / array of unknown) — nothing downstream ever applies `validateUserMediaUrl`. Upstream #22194 introduced that gate for the image/video **generation params**; the decisions `state` field was in neither its scope nor ledger issue 16's 3D `image_url` scope — this is the field both missed.

## Attack (offline RED-verified against pristine upstream `f211b184ad`; no network, no credentials)

A loader-hook import of pristine `systemOneClient.ts` with `globalThis.fetch` **mocked** — 9/9 attack vectors forwarded verbatim. The captured upstream request bodies include `"uri":"http://169.254.169.254/latest/meta-data/"`, `"uri":"file:///etc/passwd"`, `"uri":"http://127.0.0.1:8080/admin"`, plus video, question-embedded, and chat-adapter variants.

**Impact:** platform-billed, platform-triggered requests direct the provider to fetch attacker-chosen destinations — any scheme (`file://`, `gs://`), loopback/RFC1918/`169.254.169.254` hosts, credentialed URLs — with the decision answers/errors acting as a **result oracle**. Same "SSRF-by-proxy" class as ledger issue 16 (3D image URLs, fixed via solution16); this is the decisions field that both issue 16's scope and upstream #22194's scope missed.

**Catalog triage (16 decision models, registry + live models endpoint):** the gemini protocol leg is the only URI-forwarding leg — OpenAI-protocol legs inline media via the validated `imageUrlToBase64Transform` (`systemOneClient.ts:272`) or stringify the `state`.

**Live canary:** billing-blocked **pre-inference** — `google/gemini-decision-1` (the only gemini-protocol decisions model) is paidOnly, and the workflow key is Quest-only → **402 QUEST_POLLEN_ONLY**, $0 pollen spend. Artifact: `/home/z/my-project/bounty/probe-decisions-canary.json`. **Verdict: code-verified (offline RED)** per the issue-16 class precedent bar.

## Safe reproduction

1. **Offline harness (no network, no spend):** loader-hook-import the pristine `gen.pollinations.ai/src/text/systemOneClient.ts` with `globalThis.fetch` mocked; call `requestDecision({state:[{type:"image_url",image_url:{url:"http://169.254.169.254/latest/meta-data/"}}], questions:{q:{type:"noul",instructions:"Decide."}}}, {modelConfig:<gemini decisions config>})`; assert the captured upstream body contains the raw URI. Pristine main forwards it verbatim; the fix 400s before any fetch.
2. **Non-destructive live canary (billing-allowed key only, benign public host):** `POST /alpha/decisions` with `{"model":"google/gemini-decision-1","state":[{"type":"image_url","image_url":{"url":"https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Red.svg/320px-Red.svg.png"}}],"questions":{"q":{"type":"noul","instructions":"Does the provided image show a red square? Answer yes or no."}}}` — a "yes" proves the provider fetched the URI from its own network.

## Fix

`validateUserMediaUrl` gate in `geminiInput()` for **every non-`data:` media URL** — rejected with 400 and the platform's message: *"Decision media must use public HTTP(S) URLs without credentials or literal IP hosts."* The `data:` base64 inlining branch is preserved (self-contained bytes, no provider-side fetch). A single fix point covers the native decisions route, questions-embedded media, and the chat-adapter leg, because all three funnel through the one builder.

## Verification (RED → GREEN)

- **RED** (pristine upstream head `f211b184ad`): the 9 rejection cases **forward verbatim** — 9-fail.
- **GREEN** (with fix): **12/12** — 9 rejection + 3 acceptance cases added to `gen.pollinations.ai/test/text/systemOneClient.test.ts` (describe block "Gemini decision media URL policy": six `it.each` state-image vectors — IMDS, `file:///etc/passwd`, loopback IP, RFC1918, `localhost`, credentialed host — plus video + question-embedded media in one test, plus the chat-adapter leg; acceptance: a public image URL forwarded as a typed `uri` part, a `data:` URI inlined as bytes, plain-string state untouched). Every rejection also asserts `fetch` was never called.
- **Regression guards unchanged:** the 4 pre-existing suites — openrouter passthrough, Microsoft text-only gate (`hasImagePart` → 400), d3 question-count/instruction limits, openai-protocol `imageUrlToBase64Transform` inlining — pass exactly as before.
- Live canary: billing-blocked pre-inference as above ($0 spend — single 402 before any provider contact).

## Dedup

Ledger grepped — no prior entry covers the decisions `state` field: **issue 16** = 3D routes image URLs (same class, different surface, fixed via solution16); **upstream #22194** = image/video generation params (introduced the very gate this fix reuses); **issues 361/362** = unrelated mechanisms (large-body parse OOM, comma-split CPU DoS), claimed by parallel sessions mid-round (fork PRs #423/#424) and honored — no duplicates.

## Notes for review

**Watch item for a future round:** the raw-passthrough decisions legs — `cloudflare/clef-2`, `heygen/heygen-decision-1`, `jaredpalmer/kev-4b`, `respan/span-01-lite` via OpenRouter — spread the raw request (including `state` image parts) unvalidated (`requestDecision`'s no-`decisionsProtocol` branch posts `{...request, model}` verbatim). Separate leg, not verified this round. Upstream PR creation remains blocked by token scope (standing protocol).

# Issue 361 — Anonymous oversized chat bodies are fully parsed before any gate: a single keyless 33-36 MiB POST OOMs the shared gen isolate on the hottest route (`/v1/chat/completions`)

- **Severity:** High (unauthenticated, single-request, deterministic isolate exhaustion on the most-used route; the #22522 body-cap sweep applied exactly this rationale to the upload/image/3d/register routes but missed the chat route's large-body branch)
- **Affected:** upstream `main` @ `f211b184ad` — `gen.pollinations.ai/src/routes/proxy.ts:254` (`every(largeChatBody, textBodyLimit)` is the *first* handler of `chatCompletionHandlers`, before validators, `textRequestCost`, `generationAccess`), `:776-777` (`.use(auth())` identifies only — `shared/auth/api-key.ts:262` returns `null` for a keyless request and `installAuth(c, {})` continues), `gen.pollinations.ai/src/middleware/large-chat-body.ts:189-205` (the >32 MiB branch streams the whole body through `JSONParser` building the complete object graph, then `JSON.stringify(parsed)`; `requireUser()` runs only inside the per-inline-media `uploadMedia` callback — a body with no media never touches identity).
- **Fix branch:** `solution361-anonymous-large-chat-body-gate` (`161667c07b`, off upstream/main `f211b184ad`) — fork PR [#423](https://github.com/NamanSoni78/pollinationsai/pull/423) (merged; the branch also carries the fork/main union merge and a repair restoring `bodyLimit`/`HTTPException` imports that the sibling fork-sync merge had dropped from `audio.ts`, without which the gen worker module failed to load at runtime).

## Root cause

`POST /v1/chat/completions` mounts `.use(auth())` and `.use(balance)` before the route, but neither rejects anyone: `auth()` returns the result of `authenticateApiKeyRequest` — `null` for a missing key — and installs it with `installAuth(c, authResult || {})`, continuing the request; `balance` only installs helpers. The chain then enters `largeChatBody` *before* the JSON validator and the first hard gates (`textRequestCost`, `generationAccess`, `apiKeyBudgetReservation`). When `Content-Length ∈ (32 MiB, 100 MiB]` (the documented large-chat window; Cloudflare's platform body limit is 100 MiB, which is why `MAX_LARGE_CHAT_BODY` is 100 MiB), `readLargeChatBody` streams the body through `@streamparser/json` accumulating the **complete object graph** (`parser.onValue` with `paths: ["$"]`), and only afterwards `JSON.stringify(parsed)` with the 16 MiB rewrite check. The only identity touch is `c.var.auth.requireUser()` inside the `uploadMedia` callback — invoked **per inline data-URL media item**. A body with no media items (or media that never matches `inlineMedia`) never calls it: `requireUser` calls = 0 end-to-end. The mid-parse `MAX_UNOFFLOADED_BYTES` (36 MiB) check bounds the bytes read but not the *object graph*: a hostile tiny-token body converts ≤36 MiB of wire into a packed array of ~18M elements whose backing store alone (~8 B/element) exceeds the 128 MiB Workers isolate budget before the 413 is thrown — and the 413 on the compact-body size arrives only after the full parse+stringify.

## Attack (probe-verified offline against the real middleware at HEAD, keyless context)

`POST /v1/chat/completions`, no `Authorization` header, `Content-Type: application/json`, declared `Content-Length` 33.5-36 MiB, body `[0,0,0,...]` (~2 wire bytes per array element):

- **requireUser calls: 0** for the whole request (the callback never runs — no inline media).
- **RSS 197.7 → 508.1 MiB** for the 33.5 MiB body and **376.6 → 692.1 MiB** for the 36 MiB body (measured by a harness importing the real `large-chat-body.ts` with a real `Request` and a chunked `ReadableStream`; imports warmed by a 1 MiB control first). That is +310/+315 MiB — ~2.4× the entire 128 MiB isolate budget — from **one keyless POST**.
- Outcome on pristine: the parse completes and the 400/413 only fires *after* the memory is spent (the string-body variant returns the 400 "Invalid JSON body" only after streaming and parsing all 36 MiB).
- The isolate that dies serves concurrent unrelated users' requests (the chat route is the hottest text route); the request is repeatable at the edge-IP-limiter rate and trivially distributed. This is the exact mechanism #22522's own sweep cites ("an anonymous oversized body could exhaust the isolate") for the upload/image/3d/register routes — the chat route's large-body branch was missed.

The `Content-Length`-less variant is NOT exploitable (`Number(undefined) → NaN` → the middleware skips to `textBodyLimit`'s 32 MiB) — the attack requires the declared header, which every normal client/SDK sends.

## Fix

Gate the oversized branch on identity before the read (in `large-chat-body.ts`, immediately after the branch checks):

```ts
// An oversized body must not be parsed before identity is established:
// building the object graph is itself the isolate-exhaustion resource
// (#22522 capped the upload and image routes for the same reason).
c.var.auth.requireUser();
```

Anonymous oversized bodies now get 401 in ~5 ms with zero parse and zero outbound fetches. Authenticated callers keep the documented 100 MiB media-offload path unchanged — the media callback already relied on the same `requireUser`. (On the fork, the sibling-merged issue-284 gate set — `requireUser` + agentRun/permissions/budget/balance checks + file-MIME allowlist — is a superset of this gate and the merged resolution keeps the superset.)

## Verification (RED → GREEN)

- **RED** (pristine upstream head `f211b184ad`): the offline harness above proves the anonymous parse — `requireUser calls=0`, RSS +310/+315 MiB, rejection only after the full parse.
- **GREEN** (with fix): the new regression test `rejects an anonymous oversized body before parsing it` (in `gen.pollinations.ai/test/large-chat-body.test.ts`) — RED on pristine (the 33 MiB anonymous string body returns the post-parse 400, failing the 401 assertion), GREEN with fix (401 in 5 ms, `expect(fetch).not.toHaveBeenCalled()`).
- **Suites:** `large-chat-body.test.ts` 8/8 and `large-chat-body-cleanup.test.ts` 3/3 on the fix branch (the authenticated >32 MiB PDF-offload and 48 MiB mixed-media tests pass unchanged); on the merged fork tree 13/13 including the sibling's zero-balance/MIME gate tests. `tsc --noEmit` clean, biome clean on the changed files.

## Dedup

Closest priors, grepped from the 404-file ledger: **issue 284** (same middleware, different leg — 284 required *some* credential and its harm was unauthorized R2 *uploads*; its fork-side fix gated the upload callback, which is exactly why the anonymous parse leg survives at upstream HEAD; C-1 requires *no credential at all* and the harm is the parse itself), **issue 12** (media-worker upload OOM, different worker/route), **issue 133** (zod CVE amplification via deep validation trees on ≤1.6 MB bodies — a library bug, fixed by upgrading zod; C-1 is the repo's own 100 MiB parse path), **issue 114** (anonymous ≤32 MiB `/v1/responses` quadratic CPU — different route, cap regime, and resource), **issues 94/160/85** (MCP gateway body caps — different routes). No prior entry covers the chat large-body anonymous leg; the #22522 sweep window (#22297-#22308) predates this branch ordering question and did not adjudicate the chat route.

## Notes for review

The residual after this gate: an *authenticated* caller can still parse a ≤36 MiB non-media body in-memory (~same amplification) — but that is the standing trade-off the maintainers chose for every capped route in #22522 (traceable, rate-limited, billable identity), and the ≤32 MiB anonymous in-chain parses on the text-family routes are the separately-known class (issue 114 family) that #22522 deliberately left. The fork's merged issue-284 superset gate additionally refuses agent-run tokens, empty permission lists, exhausted key budgets and non-positive balances on this branch — strictly more than this PR's minimal upstream-ready gate.

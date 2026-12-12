# Issue #285 — Direct Text Provider Legs: No Fetch Deadline (Hang, Fallback Bypass, Locked Wallet Holds) and Unbounded Google Token Exchange

- **Severity:** High (availability / fallback-design bypass / reservation lock / credential-redirect on the token leg)
- **Target:** `gen.pollinations.ai/src/text/{genericOpenAIClient.ts,responses/client.ts,auth/googleCloudAuth.ts}`
- **Base Commit:** `upstream/main` `4378408810` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution283-text-direct-provider-deadlines` (`2b8d27fd48`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/313

## Root Cause

1. **The direct static-provider text transports ride plain `fetch` with no deadline of any kind.**
   `generateTextPortkey.ts:136-152` deliberately gives Portkey legs a 290 s `x-portkey-request-timeout` header (with the in-code comment explaining the deadline exists *so a silent provider returns a 408 before Cloudflare's ~300 s proxy cut and falls back like any other failure*) and gives community legs `communityEndpointFetch` (a deadline via `AbortSignal.any([callerSignal, deadline.signal])`, `communityEndpoint.ts:17-37`). But the direct static-provider branch passes `fetcher: undefined` → plain `fetch`:
   - `genericOpenAIClient.ts:503-508` (chat transport for every `directEndpoint` model — ~54 configs in `configs/modelConfigs.ts` + 5 in `providerConfigs.ts`: OpenRouter, DeepInfra, Vercel gateway, direct OpenAI incl. the Dec-11 `gpt-6.3-astra-openai` route, Azure direct, x.ai, Mistral, Perplexity, Novita, InceptionLabs, vllm-sr, Bedrock direct): `await fetcher(endpointUrl, { method: "POST", redirect: "manual", headers, body })` — no `signal`.
   - `responses/client.ts:244-249` (`callDirectResponses`, the transport for every `responsesEndpoint` leg): same shape, no `signal`.
   Because `withModelFallback` (`fallback.ts:423-442`) advances only on thrown errors, **the documented 408-then-fallback design never happens on direct legs**: a silent provider that accepts the TCP connection and stalls pins the request until the platform's ~300 s proxy cut, the caller's wallet hold (`utils/wallet-hold.ts:277-295`, reserved per attempt) stays locked, the isolate's subrequest slot stays pinned, and even a caller disconnect cannot abort the upstream.
2. **The Google service-account token exchange is unbounded and follows redirects.**
   `googleCloudAuth.ts:68-77` (`exchangeJwtForAccessToken`, feeding all Vertex text/image/audio/embedding legs): `fetch("https://oauth2.googleapis.com/token", { method, headers, body })` — no `signal`, no `redirect: "manual"`.

## Safe Offline Verification

- **RED (unpatched `4378408810`):** isolated esbuild+Node 24 tests (audit harness, `$0` live spend): the chat direct transport's fetch init keys are exactly `["body","headers","method","redirect"]` — no `signal`; the direct Responses transport likewise; the Google token leg has neither `signal` nor `redirect`.
- **GREEN (patched `2b8d27fd48`):** new suite `gen.pollinations.ai/test/text/direct-provider-deadlines.test.ts` (3 tests, vitest `vi.spyOn(globalThis, "fetch")` house style): all three legs pass `signal` (deadline recorded 290_000 / 290_000 / 10_000), the token leg pins `redirect: "manual"`, and a never-resolving fetch rejects within the deadline as a timeout-wrapped 502 upstream failure (chat/Responses) / clean null-token result (Google).
- **Regression:** `test/text` whole directory 40 files / 1204 tests green; `community-endpoints` + `static-provider-fallbacks` + `publicChat` + `responsesAdaptedChat` 399 green; `generateTextPortkey`/`genericOpenAIClient`/`responses` 192 green. Two pre-existing assertions that expected no signal were updated to assert the deadline's presence.
- **`tsc --noEmit`:** no new errors (pre-existing 35 all in untouched `src/image`, `src/model3d`, `test/image` files, baseline-verified identical).
- **Live API spend:** `$0` (strictly offline).

## Remediation

- New `gen.pollinations.ai/src/text/timeLimits.ts` exporting `DIRECT_PROVIDER_TIMEOUT_MS = 290_000` (matches the Portkey convention `PORTKEY_REQUEST_TIMEOUT_MS = 290_000` in `generateTextPortkey.ts`, landing just before the ~300 s proxy cut so a timeout throws and the fallback leg fires).
- `signal: AbortSignal.timeout(DIRECT_PROVIDER_TIMEOUT_MS)` added to both direct transports (chat + direct Responses).
- `googleCloudAuth.ts`: `TOKEN_EXCHANGE_TIMEOUT_MS = 10_000` + `redirect: "manual"` on the token exchange (10 s matches enter's userinfo-fetch convention).

## Dedup

Checked issues 4 (community text-proxy timeout — its fix explicitly scopes the override to the community path), 22/PR #26 (community response caps — community-scoped), 187 (speech fleet), 237/PR #273 (image-direct fetch), 254/PR #270 (embeddings providers), 20/PR #24 (user-image fetch), 232 (provider polling URLs), 253 (`text-bounded-upstream-response-reads` — bounds response *reads*, adds no fetch signal; verified via branch diff), and all 93 open-PR slugs + all sibling solution branches ≥258 (none touch these transports). New.

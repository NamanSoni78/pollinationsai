# Issue 346 — Gemini Live / Gemini Transcribe: a client that disconnects mid-turn gets the in-flight turn for $0 when its usage never arrives (drain-deadline settle takes the hold-release path)

- **Severity:** Medium–High (systematic under-billing on the Vertex realtime family; the exact client-abort receipt-loss class of issue 66 and upstream open PRs #22076/#22088 — which leave the Gemini adapters as the uncovered path)
- **Affected:** `gen.pollinations.ai/src/routes/geminiLiveSocket.ts` (`disconnect()` :272–303 and the upstream-frame resolution branch :247–258) and `gen.pollinations.ai/src/routes/realtime.ts` (`settleRealtimeSession` :866–920, the no-usage hold-release path) — upstream `pollinations/pollinations` main @ `6679fbdb9c` (verified unchanged at the current tip `bdc4791f2c`)
- **Fix branch:** `solution345-gemini-live-disconnect-hold` (`a20cdf54a`, off `origin/main 6679fbdb9c`; branch name claimed before the concurrent session's issue-345 — same renumber convention as the historical solution12/issue14 and solution329/issue336 notes) — **PR:** [#401](https://github.com/NamanSoni78/pollinationsai/pull/401) (upstream PR creation remains 403 for the token's scope, the standing fork fallback)
- **Dedup / lineage:** issue 66 filed the client-disconnect receipt loss for the **OpenAI realtime** proxy (`wireClose`, fixed by the grace-settlement PR); issue 196 the malformed-JSON-frame bypass of `disconnect()` on this same Gemini socket (fixed); issue 272 the realtime.ts early-close path + scribe queue caps; issue 336 the scribe queue caps; issue 345 is mirelo (unrelated). Upstream's open **#22076** (text SSE: 25 s deadline, then **the hold is billed as estimated usage**) and **#22088** (OpenAI realtime: tracks `openResponses`, sends `response.cancel`, drains 20 s, and settles **≥ the hold** for unreported responses) fix the two siblings of this family — but their `clientClosed`/`openResponses` tracking is wired only into the track middleware and the OpenAI proxy. `proxyGeminiLive`'s wiring (realtime.ts :1735–1759) never sets any of it, so **even after both PRs merge, the Gemini adapters keep the $0-release path**. No filed issue covers the Gemini drain-deadline settle — verified against the full ledger (grep for `drainTimer` / "ended before terminal usage" hits only issues 196/272, both different defects).

## Root cause

On a client disconnect with a turn in flight, `disconnect()` (geminiLiveSocket.ts:272) keeps the upstream Vertex socket open for a bounded 15 s drain so the turn's terminal `usageMetadata` can arrive — but nothing tells the billing context the client left. When the usage never arrives (a turn longer than the drain, or Vertex closing first via `providerClosed` :212–219 → `finish()`), `billing.settle()` → `settleRealtimeSession` runs with only the usage reported by **earlier completed turns**: `positiveEntries(tracking.usage)` has no entry for the in-flight turn, so the settle takes the not-billed path — **releases the wallet hold and charges nothing** for the abandoned turn's streamed input and output (for Transcribe, the 15 s drain also truncates the 45 s `TRANSCRIPTION_RECEIPT_TIMEOUT_MS` receipt window).

## Impact

- **Exploitable, repeatable:** start a turn, collect the streamed audio deltas, close the socket before `turnComplete` — if the turn runs past 15 s (attacker-chosen prompt/output length) or Vertex closes, the whole in-flight turn bills $0 while its audio was already delivered. Audio tokens are the priciest realtime leg.
- **Organic leakage:** every voice-app tab closed mid-reply loses that turn's usage.
- **No compensating control:** the hold (0.25 `UNSIZED_HOLD`, grown by `fundSession`) is released rather than consumed; upstream's own two sibling fixes (#22076/#22088) both bill the hold in exactly this situation — the family convention.

## Safe offline verification ($0 live spend, deterministic)

New `abandon` scenario in `gen.pollinations.ai/test/gemini-live-socket.test.ts` (the existing cloudflare:test harness with the mocked Vertex socket): the client closes on the first `response.output_audio.delta`, and the provider closes 25 ms later **without ever sending the terminal `usageMetadata`**:

- **RED on pristine `6679fbdb9c`:** the settle produces **no telemetry row at all** — the not-billed path ran, hold released, $0 charged (the failing assertion is literally `vi.waitFor(() => expect(telemetry).toHaveLength(1))` timing out at length 0).
- **GREEN on the fix branch:** one telemetry row with `totalPrice: 0.25` — the whole hold charged (the `max(reported price, hold)` forfeit).
- The usage-arrives-during-drain behavior is pinned by the pre-existing `disconnect` scenario (bills its actual `0.000135`, unchanged) — the fix does not forfeit when usage lands.
- Family regressions: `realtime` + `gemini-live-events` + `gemini-live-usage` + `openrouter-gemini-transcribe` **82/82**; full socket suite **7/7**; `tsc --noEmit` clean; `biome` clean.

## Fix (fork PR #401)

1. `geminiLiveSocket.ts` — `disconnect()` now marks the session abandoned when a turn is in flight (`billing.abandon()`), and (live turns have no commit to prompt a receipt) sends `response.cancel` to Vertex so its usage can arrive during the drain (Transcribe already commits on disconnect); when a Google frame resolves the turn during the drain, `billing.resume()` clears the mark so the settle bills what the turn actually reported.
2. `realtime.ts` — the billing context gains `clientClosed`/`openResponses`; a settle with the mark still set charges **the whole hold** (`max(reported price, walletHold.amount)`), covering the reported usage plus the reserve for the unreported turn; reported usage above the hold is still charged in full; the hold charge adds no second BYOP markup (`byopClientKeyId` nulled on that branch) — the same settlement core as upstream open #22088, pre-implemented for the Gemini half so the two rebase cleanly when #22088 lands.

**Spend:** `$0` live (100% offline through the repo's own vitest harness; bounty key unused).

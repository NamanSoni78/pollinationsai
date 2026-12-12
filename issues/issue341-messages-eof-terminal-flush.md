# Issue #341: Messages Adapter Drops a Terminal SSE Event Left Unterminated at EOF — Client Gets Error After Full Content, Settlement Falls to the $0 Error Path

- **Severity**: Medium–High (client-visible stream corruption on the `/v1/messages` adapter + billing falls to the error path on affected generations)
- **Target**: `gen.pollinations.ai/src/text/messages/stream.ts`
- **Base Commit**: `upstream/main` @ `0f70a86577` (fix branch off `origin/main`; defect verified at `4378408810` and unchanged by `0f70a86`)
- **Fix Branch**: `solution341-messages-eof-terminal-flush` (`547ef7bd37`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/394 (fork `main`; upstream PR creation attempted first, 403-blocked by the token's missing upstream `pull_requests:write` — same fallback as every prior round)
- **Relationship**: the $0-settlement-on-error-path class (issues 91 / 189 family) at a **different site** — this is a lost-terminal-event bug in the Chat→Messages adapter, not a settlement-sweep gap. Corpus coverage of this file (issues 41 / 59 / 126) is for other defects; no prior claim of the EOF flush. Upstream's own #21538 fixed the same class (`flush buffered upstream Responses terminal event at EOF`) for the Responses layer — this is the one SSE-consuming layer its wave missed; 11 sibling layers already flush or drain at EOF (`responses/client.ts`, `responses/stream.ts`, `adaptedChat.ts`, `chatResponse.ts`, `chat/usage.ts`, `chat/public.ts`, `genericOpenAIClient.ts`, `vercelSearch.ts`, `cohereCommandAPlus.ts`, the `track.ts` billing tee, `text-cache.ts`).

## Root Cause

The adapter's read loop ends at EOF **without flushing the TextDecoder or the SSE parser**:

```ts
while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!ended) parser.feed(decoder.decode(value, { stream: true }));
}
if (!ended) fail("Provider stream ended before completion");   // :275
```

`eventsource-parser` dispatches an event only on its blank-line separator, and the decoder holds a trailing split code point. A provider that closes right after its last data line — no final `\n\n` — leaves the buffered terminal frame (`data: [DONE]` and/or the final usage chunk) **undispatched**: `complete()` never runs, so the client receives `event: error "Provider stream ended before completion"` after the full content already streamed, `message_delta{usage}` and `message_stop` are never sent (the Anthropic Messages protocol requires both), buffered tool-use blocks are dropped entirely, and settlement falls to the error path.

## Impact

Any chat provider stream that ends without a trailing separator (flushing bug, proxy truncation, keep-alive cutoff) corrupts an otherwise-complete `/v1/messages` generation: the client sees a hard error after paying-for content, the usage event never reaches the billing tee, and the request settles through the error path instead of the completion path.

## Safe Offline Reproduction (RED → GREEN, $0 live spend, bounty key unused)

Committed `gen.pollinations.ai/test/text/messages-stream-eof.test.ts` (3 tests):

1. Stream whose last frame is `data: {…finish_reason, usage}\n\ndata: [DONE]` with **no trailing separator**: pristine HEAD emits `message_start` + content deltas + **`error`**, never `message_stop`/`message_delta` — RED. With the fix, `message_stop` and `message_delta{usage}` dispatch and no `error` is emitted — GREEN.
2. A stream that genuinely ends mid-generation still takes the error path (fix does not mask truncation) — GREEN both sides, asserted.
3. A properly terminated stream does not double-fire (`message_stop` exactly once) — GREEN both sides, asserted.

Regressions: full messages-family suites green on the branch — `messages.test.ts`, `messages-tool-choice.test.ts`, `messages-thinking.test.ts`, `streamUsageFraming.test.ts`, `incrementalSSEFraming.test.ts`, 111/111 including the new tests; `tsc --noEmit` clean.

## Fix (minimal, mirrors the repo's own idiom)

After the read loop and before the truncation error, mirror `validatedSSEStream`'s `flush()`: feed the decoder's final output and one separator so a buffered terminal frame dispatches (+8 lines incl. comment). Guarded by `!ended` so a client-side cancel never fires spurious events; genuinely truncated streams keep the error path.

Found by the round-146 fix-sibling sweep of upstream's own recent streaming fixes (#21560 / #21538 / #21558): every other SSE-consuming layer had the flush; this adapter was the sole miss.

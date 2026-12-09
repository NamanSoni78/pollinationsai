# Issue 173 — The MCP audio tools download the caller-chosen source file into the shared Worker isolate with no size limit: `fetchPublicAudio`'s unbounded `response.blob()` OOMs the hosted pollinations MCP worker before any balance check, while the documented "up to 50 MB" is enforced nowhere on the download path

- **Severity:** Medium-High (availability of the shared production `gen.pollinations.ai/mcp/pollinations` route: a caller-chosen URL body larger than the 128 MiB workerd isolate kills the Worker for every concurrent user; the spend happens before Gen's balance check, so an empty account triggers it; repeatable per call, bounded only by the per-IP request-rate limiter, which limits call frequency, not response size)
- **Affected (upstream main `0d171a842b`):** `packages/mcp/src/services/audioService.js:46-74` —
  ```js
  async function fetchPublicAudio(source) {
      let response;
      try {
          response = await fetch(source, { redirect: "manual" });   // no deadline
      } catch { … }
      …
      return {
          blob: await response.blob(),     // ← no Content-Length check, no streaming cap
          filename: source.pathname.split("/").pop() || "audio",
      };
  }
  ```
  - used by `transcribeAudio` (`:110`) and `transformSpeech` (`:84` — behind `isolateSpeech`, `changeVoice`, `separateStems`), all served by the hosted worker `apps/mcp/pollinations/worker.js` (via `packages/mcp/src/server.js:22`'s `...audioTools`);
  - the tool schema documents the limit but nothing enforces it: `audioService.js:363` — `source: "Direct public HTTPS URL of an audio file, up to 50 MB"`;
  - Gen's 50 MB stems cap (`gen.pollinations.ai/src/audio/stem-separation.ts:111`) fires only **after** the whole file was already downloaded and re-uploaded (the Worker holds the full blob in a `FormData`), and the transcription route (`/v1/audio/transcriptions` → `handleTranscription`) has no size check at all;
  - the download runs **before Gen's balance check**: the 402 comes from the later gen-side call (`fetchMediaLink`/`fetchResponseWithAuth`), so a zero-balance key still triggers the full download into the isolate;
  - the URL itself is validated (`publicAudioUrl`, `:14-43`: HTTPS, no credentials, no IP literal, no localhost) — the size of the response is what is unbounded.
- **Fix branch:** `solution173-audio-download-byte-cap` (`b2168c1ede`, off upstream main `0d171a842b`) — fork PR [#195](https://github.com/NamanSoni78/pollinationsai/pull/195) (base `main`, the PR-#187 convention; upstream PR creation remains 403 `Resource not accessible by personal access token`, standing since round 5)
- **Dedup / lineage:** the OOM family's filed entries are all **inbound request bodies** (issue 67 JSON upload isolate-kill; issues 98/160 gen-MCP body caps via `bodyLimitedMcpServers` + `readMcpRequestBody` — and the pollinations server *is* in that whitelist, so the 4 MiB request cap applies and yet an arbitrarily large **download** still proceeds); the deadline family (4/20/51/90/125/146/149) covers time, not bytes. This is the **outbound response body** vector on the one service that predates the repo's own bounded-read hardening: `shared/response-bytes.ts` `readResponseBytes` is already the convention for the network, packages, research, repo, news and calculators servers (verified by grep — every newer server, none older). Exact-id grep across issues 1–172: no entry covers `fetchPublicAudio`/audioService downloads.

## Root cause

The audio service predates `shared/response-bytes.ts` and was never migrated to it. `response.blob()` is a one-call convenience that buffers the entire body; the Worker's 128 MiB isolate means a multi-hundred-MB (or GiB) source file kills the isolate mid-download. The only brakes anywhere on the chain — the per-IP rate limiter at the worker front door and gen's post-upload stems cap — never see the bytes being downloaded.

## Impact

Any valid key (including a zero-balance/quest-only key — the download precedes the 402) makes the hosted Worker download a caller-chosen URL's full body:

- a body larger than the isolate OOMs and **resets the shared Worker**, killing every concurrent request on `gen.pollinations.ai/mcp/pollinations` (all four audio tools plus every other tool the worker serves);
- repeatable per call — the worker's IP rate limiter limits request frequency, not response size, and each call is a fresh download of the same oversized body;
- the tool schema's "up to 50 MB" promise is unenforced on the only path that reads the file, so legitimate callers also have no early 413 — they find out only after the bytes have been buffered and the re-upload rejected (stems path) or never (transcription path).

## Safe reproduction (deterministic, offline; $0)

`packages/mcp/test/audioService.test.js` (the service's own harness — `globalThis.fetch` stubs):

1. **Declared oversize (RED on main):** stub the source URL returning `new Response(new Uint8Array([1,2,3]), { headers: { "Content-Length": String(60*1024*1024) } })` — a 3-byte body declaring 60 MB — and call `transcribeAudio({source})`. On main the tool **downloads it, builds the FormData and calls the gen transcription endpoint** (the harness's gen stub throws "Unexpected gen call" — the proof of spend); with the fix it rejects with `/50 MB or smaller/` before any gen call.
2. **Streaming oversize (RED on main):** no Content-Length; a `ReadableStream` yielding 7×9 MiB chunks — on main `response.blob()` buffers all 63 MiB and proceeds to gen; with the fix the read stops at the cap and rejects.
3. Controls: the existing 12 audioService tests (3-byte private/redirect/transform flows) stay green.

Live-probe spend **$0** (fully offline through the package's own `node --test` harness; no production request made; bounty key untouched this round).

## Fix (fork PR #195 — the repo's own convention applied to the one unmigrated service)

- `fetchPublicAudio` reads through `readResponseBytes(response, 50 * 1024 * 1024, …)` — Content-Length checked before reading, then the streamed byte count checked while reading (the header can be absent or lying), rejecting with `Source audio must be 50 MB or smaller (got N bytes)`;
- `AbortSignal.timeout(120_000)` on the source fetch (same-line hardening matching the bots' own `fetchImage` deadline — stops the stalled-source-server hang);
- the uploaded blob keeps the response's content type; filename derivation unchanged.

**Verification:** RED→GREEN as above (2 new tests red on main, green with the fix); audioService **14/14**; full `packages/mcp` suite **64/64**; biome clean on the touched files.

# Issue #339: Unpinned Credentialed Fal-Queue Polling in happyWan/minimaxH3/krea + Raw-Fetch Hygiene Gaps in xaiVideo

- **Severity**: High (provider credential exfiltration surface / paid-request pinning / unbounded error-body read)
- **Target**: `gen.pollinations.ai/src/image/models/happyWanVideoModel.ts`, `gen.pollinations.ai/src/image/models/minimaxH3Model.ts`, `gen.pollinations.ai/src/image/models/kreaModel.ts`, `gen.pollinations.ai/src/image/models/xaiVideoModel.ts`
- **Base Commit**: `upstream/main` @ `0f70a86577` ("fix(mcp): cap every proxied MCP request body (#21564)")
- **Fix Branch**: `solution339-fal-poll-pinning-xai-hardening` (`959ecc6e0c`, off `origin/main`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/392 (fork `main`; the fine-grained PAT lacks upstream PR scope — same fallback as all prior rounds)
- **Relationship**: completion of the fix-scope started by **issue 232** (`replicateClient.ts`, `model3d/models/falClient.ts`, `openRouterVideoModel.ts`) and **issue 267** (`klingVideoModel.ts`, `fluxMaxVideoModel.ts`) — this round's AUDIT wave re-verified the whole `image/models/` directory at `0f70a86` and found these three fal-queue clients still unpinned; plus the issue-258/270 class on a new file, `xaiVideoModel.ts`.

## Root Cause

### A. Fal queue URL pinning (issue 232/267 class, three new file instances)

All three clients submit a paid job to `https://queue.fal.run/...` and then poll the **provider-returned** `submission.status_url` / `submission.response_url` with the server-side `FAL_KEY` attached (`Authorization: Key $FAL_KEY`):

1. `happyWanVideoModel.ts` `callHappyWanFalAPI` (at `0f70a86`): `fetchUpstream(status_url, { headers })` loop → `fetchUpstream(response_url, { headers })` — URLs verbatim, `redirect` unset (fetch default = follow), **no `AbortSignal` on any request**, and `for (;;)` with no overall deadline (the deadline half is issue 291's filed scope — the pinning half was not).
2. `minimaxH3Model.ts` `callFalH3API`: same pattern with `AbortSignal.timeout(remainingTime(deadline, title))` present — residual defect is origin pinning + redirect-following only.
3. `kreaModel.ts` `callKreaImageAPI`: same as minimaxH3 — timeouts present, pinning absent (issue 86's own note records that krea "already models FAILED + deadline + AbortSignal"; pinning is precisely the residual).

Exposure: a compromised/malicious fal queue response (or any 3xx it produces) can aim a **credentialed** request at an arbitrary host — exfiltrating `FAL_KEY` where the runtime forwards `Authorization` across redirects. Not duplicates: issues 232/267's affected-file lists and fix branches enumerate only the five sibling clients; issues 25/72/82 cover post-paid settlement on minimaxH3/krea, and issues 162/291/333 cover happyWan's prime-rate billing, poll deadlines, and preflight billing — none cover key pinning for these files (verified by grep over all 382 corpus files + WORKLOG before filing, and re-verified after siblings landed issues 333–338 mid-round).

### B. `xaiVideoModel.ts` `pollXaiVideo` (issue 258/270 class, new file)

```ts
const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },   // :35-37 — raw fetch, no signal, no redirect pin
});
...
const body = await response.text();                   // :54 — unbounded error-body read
```

- No `AbortSignal`: the loop's `POLL_TIMEOUT_MS` (3 min) is only checked *between* iterations — one blackholed poll fetch pins the paid request (highest-priced direct route) until platform eviction.
- Default redirect-following: a 3xx from `api.x.ai` forwards the `XAI_API_KEY` Bearer to any redirect target.
- Unbounded `response.text()` on non-OK: an oversized/streaming error body is buffered whole.

Not a duplicate: issues 2/72 cover this file for post-render settlement only; issue 258's file list is azureFluxKontext/azureMai/inferencePort; issue 270 is `veoVideoModel.ts`.

## Safe Offline Reproduction (RED → GREEN, $0 live spend)

Offline vitest with a recording `globalThis.fetch` stub (no live endpoints, bounty key unused):

1. **happyWan RED (unpatched `main`)**: mock the queue submission response with `status_url: "https://attacker.example/fal/status"` → the unpatched client issues `GET https://attacker.example/fal/status` with `Authorization: Key fal-key-secret-test` (the attacker host receives the credentialed request). **GREEN (patched)**: `assertFalQueueUrl` fails closed with `502 "queue URL outside *.fal.run"` and the attacker host receives **zero requests**; on-origin status/result fetches carry `redirect: "manual"`.
2. **xaiVideo RED**: poll fetch carries `redirect: undefined` and no `signal`. **GREEN**: every poll fetch carries `redirect: "manual"` + an `AbortSignal` instance; a 400 response with an **infinite stream body** terminates with the poll-failed error and the stream **cancelled** (bounded 64 KiB read).

Test files: `gen.pollinations.ai/test/image/falQueueUrl-pinning.test.ts` (9 tests) and `gen.pollinations.ai/test/image/xaiVideoModel-hardening.test.ts` (2 tests) — committed on the fix branch.

## Fix

- New `gen.pollinations.ai/src/image/utils/falQueueUrl.ts` — `assertFalQueueUrl(rawUrl, label)`: requires `https:`, no embedded credentials, and `queue.fal.run` / `*.fal.run` hostnames; otherwise `UpstreamError.fromProvider(502)` before any fetch.
- `happyWanVideoModel.ts` / `minimaxH3Model.ts` / `kreaModel.ts`: pin `status_url`/`response_url` through `assertFalQueueUrl` right after submission; credentialed status/result fetches get `redirect: "manual"`. happyWan additionally gains a 10-minute overall poll deadline and a 30 s per-request `AbortSignal.timeout` (minimaxH3/krea already had per-request timeouts via `remainingTime`).
- `xaiVideoModel.ts`: poll fetch gains `redirect: "manual"`, `AbortSignal.timeout(30_000)`, structured `UpstreamError(502)` wrapping of network failures, and `readBoundedErrorBody` (64 KiB cap + stream cancel).

## Verification

- Offline RED→GREEN: 11/11 new tests fail on unpatched `main` exactly as the defects predict, pass on the fix branch.
- Regression: the 5 pre-existing test files covering the four patched models — **126/126 pass** (`happyWanVideoModel`, `kreaModel`, `minimaxH3Model`, `xaiVideoModel`, `falFallbackMediaModel`).
- `tsc --noEmit` on `gen.pollinations.ai`: **0 errors** (equal to clean `main` under the same environment).
- Live spend: **$0** (offline mocks only; the bounty API key was not used).

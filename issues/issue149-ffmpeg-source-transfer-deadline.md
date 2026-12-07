# Issue 149 — ffmpeg MCP's source-transfer phase has no deadline: a stalled source pins the container, the worker request, and the gateway request forever — and is never billed

- **Severity:** Medium-High (availability + cost; cross-tenant wedge at 100 container instances; unbilled container time)
- **Affected:** `apps/mcp/ffmpeg/worker.js` — `fetchSource()` fetches without an `AbortSignal` and fire-and-forgets the body pipe; `apps/mcp/ffmpeg/container-runtime.js` — `saveInputs()` awaits the `tee` exec's `exitCode` with no deadline; `gen.pollinations.ai/src/routes/mcp.ts` — the `/mcp/ffmpeg` gateway `binding.fetch()` has no timeout. Upstream `pollinations/pollinations` main @ `54cff93396` (2026-12-07); `max_instances: 100` (`apps/mcp/ffmpeg/wrangler.jsonc`).
- **Fix branch:** `solution149-ffmpeg-source-transfer-deadline` (`f0ddd6d13a`, off `54cff93396`) — fork PR [#166](https://github.com/NamanSoni78/pollinationsai/pull/166)
- **Dedup:** the round-30 registry recorded "`fetchSource` passes no AbortSignal … hardening, OOM determinism unproven offline" as a below-gate residual. This round the transfer phase was re-traced end-to-end and the *deadline gap* is the actual defect (not just a missing hardening): `FFMPEG_MAX_RUN_MS` arms only around the FFmpeg exec, so the transfer phase is unbounded — and it is deterministically provable offline with the repo's own harness, so it passes the gate and is filed. Issue 6 covers the ffmpeg args-protocol bypass and (now-fixed) source *count*; issue 21 is `pollinations-mcp` audioService (a different app's fetch caps); issue 51 is the ZONOS GPU deadline family; issues 85/94 are MCP *body* caps. No prior entry covers the ffmpeg *transfer-phase deadline*.

## Root cause

The only time bound in the whole tool call is the FFmpeg exec kill timer. The input-transfer phase runs **before** it and is unbounded at every hop:

1. `fetchSource()` (`worker.js:55-92` pre-fix) calls `fetchImpl(url, { redirect: "manual" })` with **no signal** — a source server that answers `200` with a plausible `Content-Length ≤ 100 MB` and then never delivers body bytes passes every validation (URL policy, size pre-check).
2. The body is piped fire-and-forget: `response.body.pipeTo(input.writable).catch(() => undefined)` — nothing observes the pipe stalling.
3. `saveInputs()` (`container-runtime.js:23-37`) awaits `write.exitCode` of each `tee /work/inputN` exec with **no deadline** — a never-delivering body means `tee` never exits.
4. The run deadline is consulted only **after** `saveInputs` returns (`container-runtime.js:50`), and the kill timer arms only around the ffmpeg exec (`container-runtime.js:72`). `FFMPEG_MAX_RUN_MS` is therefore never reached by a stalled transfer.
5. Upstream of the worker, the gen gateway's `binding.fetch()` for `/mcp/ffmpeg` (`routes/mcp.ts`) passes no timeout, and the MCP handler awaits the whole tool call — so the wedge chains: 1 gen request slot + 1 ffmpeg-worker request slot + 1 container instance per stalled call.
6. `reportUsage` runs only when the call settles (`inContainer`'s tail), so a stalled call emits **no usage receipt** — the container time accrues to the platform unbilled.

## Impact

One request per stalled source wedges one of each: a gen isolate slot, an ffmpeg worker request, and a container instance. `max_instances` is 100, so ~100 stalled calls (an authenticated free-tier key suffices — `runFfmpeg` is a receipt-billed tool reachable with a positive balance) pin every ffmpeg MCP container instance and deny the service cross-tenant for as long as the attacker keeps source servers dribbling headers. Every pinned call is also **unbilled container runtime** (`cloudflare.container.basic_runtime.v1` accrues; no receipt settles). No data or money loss — availability plus cost.

## Safe reproduction (deterministic offline; $0 live)

Reproduced on unpatched `54cff93396` with the app's own `createHarness` (`apps/mcp/ffmpeg/worker.test.js` — mocked fetch/container, no network):

- Mocked `fetchImpl` returns `new Response(new ReadableStream({ start() {} }), { headers: { "Content-Length": "100000000" } })` — valid headers, plausible size, body that never yields a byte.
- `tools/call runFfmpeg` raced against a 500 ms window: the call **never settles** (`{ settled: false }`), `calls.run` records nothing, `calls.destroy === 0` (container never destroyed), and no usage header is ever attached (no cost receipt). On unpatched main the proof exits with "RED CONFIRMED: tool call never settled within the window".

With the fix and the two committed pin tests (`sourceTimeoutMs: 50`), the same stalled shape settles in ~55 ms, the container is destroyed, and a billed receipt is emitted.

## Fix (`solution149-ffmpeg-source-transfer-deadline`)

```diff
+export const FFMPEG_SOURCE_TIMEOUT_MS = 30_000;            // ffmpeg.js

 async function fetchSource(source, fetchImpl, createFixedLengthStream, sourceTimeoutMs) {
     let url = validateSourceUrl(source);
+    // One deadline for headers and body alike: a source that answers and
+    // then stalls would otherwise pin the container, the worker request,
+    // and the gateway request forever while never reaching the run
+    // deadline (which arms only around the FFmpeg exec).
+    const signal = AbortSignal.timeout(sourceTimeoutMs);
     let response;
     for (let redirects = 0; ; redirects += 1) {
-        response = await fetchImpl(url, { redirect: "manual" });
+        try {
+            response = await fetchImpl(url, { redirect: "manual", signal });
+        } catch (error) {
+            if (signal.aborted) {
+                throw new ToolFailure(502, "Source fetch timed out");
+            }
+            throw error;
+        }
```

plus threading `dependencies.sourceTimeoutMs` into `runTool`/`probeTool`/`createWorker` (default `FFMPEG_SOURCE_TIMEOUT_MS`; overridable so tests shrink it). 30 s matches the source-deadline precedent (issue 21's 30 s `SOURCE_FETCH_TIMEOUT_MS`).

- **Headers-phase stall** → the fetch aborts; mapped to `ToolFailure(502, "Source fetch timed out")` — settles before any container starts, unbilled (consistent with existing pre-fetch failures: no cost header on 400/413 paths).
- **Mid-body stall** → the abort errors the body stream; the error propagates through `pipeTo` → the `tee` exec fails → `saveInputs` returns its stderr → the call settles with 422/502 semantics, the container is destroyed in `inContainer`'s `finally`, and the **measured duration is billed** — correct cost accounting, since the container was alive while the source stalled.
- **One signal covers the whole source** (headers, up to 5 redirect hops, and body transfer) rather than per-hop deadlines, so a redirect loop can't extend the stall.
- `probeMedia` shares `fetchSource` and gets the same bound.

## Tests

Two new pins in `apps/mcp/ffmpeg/worker.test.js` (both use `createHarness` with signal-honoring fetch mocks that mirror real fetch abort semantics):

1. **"a stalled source body times out, releases the container, and bills the run"** — `isError`, `calls.destroy === 1`, usage receipt with status 502 and a cost header.
2. **"a source that never answers headers times out before any container starts"** — `isError` matching `/Source fetch timed out/`, `calls.run === 0`, `calls.destroy === 0`, no cost header.

Full suite: **17/17** green (15 regression + 2 new); `biome check` clean; no live probes — spend **$0**.

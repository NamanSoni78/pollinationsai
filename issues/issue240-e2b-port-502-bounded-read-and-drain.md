# Issue 240: Unbounded `response.clone().text()` on HTTP 502 in `gen.pollinations.ai` E2B Shared Port Proxy & `upstreamError` (Worker OOM DoS & Stream Leak)

- **Severity:** High (Availability / Resource Exhaustion DoS on shared `gen.pollinations.ai` Cloudflare Worker isolate)
- **Component:** `gen.pollinations.ai/src/routes/e2b.ts` (`forwardPort`, `upstreamError`, `logIn`)
- **Base Commit:** `upstream/main` `15c191d`
- **Fix Branch:** `solution240-e2b-port-502-bounded-read-and-drain` (`ddedbb2`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/259

## Root Cause
1. **Unbounded 502 clone read in `forwardPort` (`gen.pollinations.ai/src/routes/e2b.ts`):**
   On warm-cache shared-port requests (`woken === cached`), when the proxied sandbox returns HTTP `502`, `forwardPort` inspects the response body using:
   ```ts
   !(await response.clone().text()).includes("sandbox was not found")
   ```
   Because `response.clone()` tees the readable stream while `.text()` drains the entire clone into a string in memory without any byte cap, a user-controlled service listening on a shared sandbox port can return HTTP `502` with a large body (exceeding Cloudflare Workers' 128 MiB isolate RAM limit), causing the shared `gen.pollinations.ai` isolate to OOM and disrupt co-located requests. Additionally, when the 502 *does* match `"sandbox was not found"` and `forwardPort` retries, the original `response.body` was never cancelled.
2. **Unbounded `response.text()` in `upstreamError`:**
   `upstreamError(response)` called `(await response.text()).slice(0, 300)`, buffering the entire upstream or sandbox `envd` error body before slicing to 300 characters.
3. **Unbounded `logIn` fetch to sandbox `envd` `/files`:**
   `logIn()` called `fetch()` against the sandbox's `envd` port without `redirect: "manual"`, without an `AbortSignal.timeout`, and without cancelling `response.body` on success.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) with isolated Node 18 stream tests and regression coverage added in `gen.pollinations.ai/test/e2b.test.ts`:
- **Before fix (RED):** `response.clone().text()` on a 512 KiB `502` `ReadableStream` pulled all `501` chunks and buffered all `512000` bytes into memory.
- **After fix (GREEN):**
  - `peekResponsePrefix(response, 4096)` read at most `4096` bytes (`<= 5` chunks), avoided `response.clone()` teeing/deadlocks, and streamed all `512000` bytes intact on passthrough.
  - Cancelling the returned `peeked.response.body` on retry cleanly cancelled the upstream stream.
  - `readResponsePrefix(response, 4096)` capped `upstreamError` reads to `4096` bytes and cancelled the stream.
  - Detection of E2B's genuine `"The sandbox was not found"` 502 response remained intact.

## Remediation
- Added `peekResponsePrefix(response, 4096)` to inspect at most 4 KiB of a `502` response without `response.clone()`, returning a replayable streaming `Response` and cancelling the discarded body before retry.
- Added `readResponsePrefix(response, 4096)` and updated `upstreamError()` to bound error body reads and cancel the upstream stream.
- Hardened `logIn()`'s `envd` `/files` fetch with `redirect: "manual"`, `AbortSignal.timeout(15_000)`, and `await response.body?.cancel()` on success.

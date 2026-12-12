# Issue #263: `infra-watch` Unbounded Community Probe Reads (Worker OOM), Prototype Tool Dispatch, and Missing Redirect/Body-Cancel Guards (`operations/monitoring/infra-watch`)

- **Severity:** High
- **Targets:**
  - `operations/monitoring/infra-watch/src/probes.js`
  - `operations/monitoring/infra-watch/src/investigate.js`
  - `operations/monitoring/infra-watch/src/delivery.js`
- **Base Commit:** `upstream/main` @ `4378408`
- **Fix Branch:** `solution263-infra-watch-probe-body-cap-and-tool-hardening` (`4aecbb6`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/282

## Root Cause

1. **Singleton Durable Object OOM via unbounded `await res.text()` on untrusted community model probes (`probes.js`):**
   - `infra-watch` runs inside a singleton Cloudflare Durable Object (`Watch`, 128 MB RAM limit) and probes untrusted third-party community text/image models (`PROBE_POOL = 4` concurrent probes).
   - `probe()` called `await res.text()` without any byte cap — even on `!res.ok` where neither `textProbeResult` nor `imageProbeResult` reads the body — and omitted `redirect: "error"` (allowing redirects to forward `COMMUNITY_PROBE_KEY`). An oversized or streaming response from a malicious/misbehaving community model can OOM-crash the singleton Durable Object and halt all infrastructure monitoring, alerting, and domain-hold sweeps.

2. **Prototype-chain tool invocation & missing redirect pinning (`investigate.js`):**
   - `runTool()` looked up `tools[call.function?.name]` without `Object.hasOwn(tools, name)`, allowing inherited `Object.prototype` functions (`constructor`, `toString`, etc.) to be invoked by model tool calls.
   - `pipe()` (`TINYBIRD_TOKEN`) and `chat()` (`POLLINATIONS_API_KEY`) omitted `redirect: "error"`.

3. **Non-OK response body leak & redirect following (`delivery.js`):**
   - `send()` never cancelled `res.body` on non-OK responses, leaking Cloudflare Worker subrequest connections across retries, and both `send()` and `edit()` omitted `redirect: "error"`.

## Safe Offline Verification

- Ran `node --experimental-global-webcrypto --test` across `probes.test.js`, `delivery.test.js`, `investigate.test.js`, and `rules.test.js`: **105/105 passed** (`$0` live spend), including new regression tests verifying:
  - oversized probe streams are cancelled and rejected with `PROTOCOL` (`stream exceeded maximum response size`)
  - `!res.ok` probe responses immediately cancel `res.body`
  - `constructor` and `toString` tool calls return `{ error: "unknown tool" }`
  - `redirect: "error"` is set on probe, investigate, and webhook fetches, and non-OK webhook bodies are cancelled.

## Fix Summary

- Added `readBoundedText(res, maxBytes)` (`MAX_TEXT_PROBE_BYTES = 2 MiB`, `MAX_IMAGE_PROBE_BYTES = 12 MiB`), immediate `!res.ok` body cancellation, and `redirect: "error"` in `probes.js`.
- Guarded `runTool()` with `Object.hasOwn(tools, name)` + `typeof tool === "function"`, and added `redirect: "error"` to `pipe()` and `chat()` in `investigate.js`.
- Cancelled non-OK `res.body` in `send()` and added `redirect: "error"` to `send()` and `edit()` in `delivery.js`.

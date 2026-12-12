# Issue 231 — Unbounded outbound fetch deadlines and uncancelled probe streams in Azure sandboxes client

- **Severity:** High (Worker hang & connection/stream exhaustion across up to 60 `waitForEnvd` probes + Entra/ACA calls)
- **Affected (HEAD `c936d1f8`):**
  - `gen.pollinations.ai/src/routes/azure-sandboxes.ts:91, 128, 273`
- **Fix branch:** `solution231-azure-sandboxes-fetch-deadlines-and-drain` (`ceae481e`, off `origin/main` `c936d1f8`) — fork PR [#256](https://github.com/NamanSoni78/pollinationsai/pull/256)

## Root cause

`azureToken()`, `aca()`, and `waitForEnvd()` all call `fetch()` with no `AbortSignal.timeout`. In `waitForEnvd()`, up to 60 sequential health probes run without a per-probe timeout and never cancel `response.body`, leaking response streams on Cloudflare Workers; `azureToken()` also leaves non-OK response bodies uncancelled.

## Safe offline verification ($0 live spend)

Offline `node --test` (`test_220.mjs`): **RED on `c936d1f8`** → **GREEN on `ceae481e`**.

## Fix

Added `AbortSignal.timeout` deadlines (`15_000` ms on `azureToken`, `30_000` ms composed with `init.signal` on `aca`, `5_000` ms on `waitForEnvd`) and cancelled `response.body` on every `waitForEnvd` probe and non-OK `azureToken` response.

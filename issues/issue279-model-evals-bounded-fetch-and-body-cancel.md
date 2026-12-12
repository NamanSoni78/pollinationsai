# Issue 279: Missing fetch timeout in `fetchTextModels` and unbounded `res.json()` reads in `operations/monitoring/model-evals/lib/gen.js`

- **Severity:** Medium–High (eval runner hang / OOM from untrusted community model responses)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution279-model-evals-bounded-fetch-and-body-cancel` (`7e0fd2b28`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/309

## Root Cause
In `operations/monitoring/model-evals/lib/gen.js`, `fetchTextModels()` omitted `AbortSignal.timeout`, both `fetchTextModels()` and `ask()` called `res.json()` without any byte limit, and `ask()` did not cancel `res.body` on `429` retries or non-OK responses.

## Safe Offline Reproduction
Mock `globalThis.fetch` for `/text/models` and `/v1/chat/completions` returning `429`/`502` or oversized `200 OK` streams:
- **Before fix (RED):** `fetchTextModels` passed `signal: undefined`, and `429`/`502` error bodies were never cancelled (`errCancelled: false`).
- **After fix (GREEN):** `fetchTextModels` passes `AbortSignal.timeout(30_000)`, `readBoundedJson()` cancels and rejects responses exceeding `4 MiB` (catalog) / `2 MiB` (chat), and `ask()` cancels `429`/`!res.ok` streams.

## Fix
- Added `readBoundedJson()` and `AbortSignal.timeout(30_000)` to `operations/monitoring/model-evals/lib/gen.js` plus `res.body?.cancel()` on `429` and `!res.ok` branches.
- Added offline unit tests in `operations/monitoring/model-evals/run.test.js` (`tsx --test run.test.js` — 21/21 passed; `node --test pairs.test.js` — 7/7 passed).

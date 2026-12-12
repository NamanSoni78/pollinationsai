# Issue 260: `infra-watch` `delivery.js` reads `res.json()` outside `withTimeout`, leaks error bodies, and sleeps uncapped on `429`

- **Severity:** High (permanent `Watch` `exclusive()` run-lease wedge / alerting outage)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution260-infra-watch-delivery-body-timeout-and-cap` (`e11781797`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/295

## Root Cause
In `operations/monitoring/infra-watch/src/delivery.js`, `send()` called `withTimeout(TIMEOUT_MS, ...)` only around `fetchImpl(...)`, clearing the abort timer as soon as response headers arrived. `await res.json?.()` ran outside `withTimeout`, violating `exclusive()`'s documented invariant that every network operation is bounded. Additionally, non-OK responses never cancelled `res.body`, and `429` `Retry-After` headers were multiplied by `1000` with no upper or lower clamp.

## Safe Offline Reproduction
Mock `fetchImpl` returning a `200 OK` response whose `json()` never resolves, and a `429` response with `Retry-After: 86400`:
- **Before fix (RED):** `send()` hung indefinitely on the stalled `200 OK` body read, slept `86_400_000` ms on `429`, and did not cancel the error body.
- **After fix (GREEN):** `send()` aborts and cancels the stalled body when `timeoutMs` expires, cancels non-OK bodies, and clamps `429` delays to `[0, 120_000]` ms (preserving existing 65s cooldown tests).

## Fix
- Moved `res.json()` inside `withTimeout()` via `readJsonWithSignal()` in `operations/monitoring/infra-watch/src/delivery.js`, cancelled non-OK response bodies, and clamped `429` `Retry-After` delays to `[0, MAX_429_RETRY_AFTER_MS]` (`120_000` ms).
- Added offline regression tests in `operations/monitoring/infra-watch/src/delivery.test.js` (`node --test src/delivery.test.js` — 17/17 passed).

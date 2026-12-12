# Issue 242: Non-Finite/Unbounded `extendLease` Timeout, Unguarded E2B Control/Login Fetches, and Unbounded 502/Error Reads in `gen.pollinations.ai/src/routes/e2b.ts`

- **Severity:** High (Availability / Resource Exhaustion & SSRF/Redirect Hardening on `gen.pollinations.ai`)
- **Component:** `gen.pollinations.ai/src/routes/e2b.ts` (`extendLease`, `e2b`, `logIn`, `getSandbox`, `forwardPort`, `upstreamError`)
- **Base Commit:** `upstream/main` `15c191d`
- **Fix Branch:** `solution242-e2b-timeout-deadlines-and-502-cap` (`2caddd6`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/262
- **Note on Concurrent Sibling PR:** Complements concurrent sibling PR #259 (`solution240-e2b-port-502-bounded-read-and-drain`) by additionally fixing `extendLease` non-finite/`> MAX_TIMEOUT_SECONDS` validation, `e2b()` control-plane timeouts & `redirect: "manual"`, `getSandbox()` 404 body draining, and strict `/^\d+$/` `Content-Length` validation.

## Root Cause
1. **`extendLease` timeout validation:** Did not reject non-finite values (`1e309`/`Infinity`/`NaN`) or values exceeding `MAX_TIMEOUT_SECONDS`.
2. **Unguarded control-plane & `envd` fetches:** `e2b()` and `logIn()` lacked `redirect: "manual"` and `AbortSignal.timeout`, and `getSandbox()` did not cancel/drain the `404` response body.
3. **Unbounded 502 / error buffering & loose `Content-Length` parsing:** `forwardPort()` (`502`) and `upstreamError()` buffered full response bodies via `response.clone().text()` / `response.text()`, and `Content-Length` checks accepted non-digit prefixes via loose `Number()`/`parseInt()` parsing.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) with regression tests in `gen.pollinations.ai/test/e2b-hardening.test.ts`:
- Verified `extendLease` rejects non-finite and `> MAX_TIMEOUT_SECONDS` inputs.
- Verified `e2b()` (`30_000 ms`) and `logIn()` (`15_000 ms`) set `redirect: "manual"` and `AbortSignal.timeout`, and `getSandbox()` cancels 404 bodies.
- Verified `readBoundedTextPrefix` caps 502 (`4096` bytes) and `upstreamError` (`1024` bytes) reads and cancels excess streams, and `Content-Length` validates strictly against `/^\d+$/`.

## Remediation
- Hardened `extendLease`, `e2b()`, `logIn()`, `getSandbox()`, `forwardPort()`, `upstreamError()`, and `Content-Length` parsing in `gen.pollinations.ai/src/routes/e2b.ts`.
- Added regression tests in `gen.pollinations.ai/test/e2b-hardening.test.ts`.

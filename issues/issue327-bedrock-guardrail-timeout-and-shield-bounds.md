# Issue 327 — Bedrock Safety Guardrail Missing Timeout in `applyGuardrail()` & Unbounded/Redirect-Following `checkShield()`

- **Severity:** High (Worker hang / wallet reservation lock on safety-checked generation requests + SigV4 credentialed redirect & unbounded JSON read)
- **Affected:** `gen.pollinations.ai/src/utils/bedrock-guardrail.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution327-bedrock-guardrail-timeout-and-shield-bounds` (`6c6cd4c`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/377

## Root Cause

1. `applyGuardrail()` runs on safety-checked generation requests in `gen.pollinations.ai` (`privacy`, `secrets`, and content guardrails), but created `new FetchHttpHandler()` with no `requestTimeout` and called `client.send(new ApplyGuardrailCommand(...))` without an `abortSignal`. Unlike `checkShield()` (which already enforced a 10 s timeout), a stalled Bedrock `ApplyGuardrail` call could pin the Cloudflare Worker isolate and hold the caller's wallet reservation until platform eviction.
2. `checkShield()` sent an AWS SigV4-signed `POST` request with `Authorization` without `redirect: "error"`, read the response via unbounded `result.json()` with no byte cap, and did not cancel `result.body` in `finally` on read/parse failure.

## Safe Offline Verification (`$0` live spend)

- **RED (unpatched `4378408`):** Verified via `esbuild` + Node 18 mock `fetch` that `checkShield()` issued `Request` with `redirect: "follow"` and buffered a 400 KiB JSON payload without limit, while `applyGuardrail()` omitted both `requestTimeout` and `abortSignal`.
- **GREEN (patched `6c6cd4c`):** Added `gen.pollinations.ai/test/bedrock-guardrail.test.ts` and ran isolated `esbuild` + Node 18 verification (`2/2` passing) confirming `redirect: "error"`, `BEDROCK_GUARDRAIL_TIMEOUT_MS = 10_000`, rejection of responses exceeding `256 KiB`, and stream cancellation in `finally`.

## Fix

- Exported `BEDROCK_GUARDRAIL_TIMEOUT_MS = 10_000` and `MAX_SHIELD_RESPONSE_BYTES = 256 * 1024`.
- Passed `requestTimeout: BEDROCK_GUARDRAIL_TIMEOUT_MS` to `FetchHttpHandler` and `{ abortSignal: AbortSignal.timeout(BEDROCK_GUARDRAIL_TIMEOUT_MS) }` to `client.send()` in `applyGuardrail()`.
- Added `redirect: "error"`, `readResponseText(result, MAX_SHIELD_RESPONSE_BYTES, ...)`, and `finally { await result.body?.cancel().catch(() => {}); }` to `checkShield()`.

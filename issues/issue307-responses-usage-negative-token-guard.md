# Issue 307 — Negative / Non-Numeric Token Injection in `/v1/responses` Usage Normalization (`ResponseUsageSchema` + `usage-headers.ts`)

- **Severity:** High (Billing integrity — hidden prompt-token inflation & silent 100% input-token billing bypass)
- **Affected:**
  - `shared/schemas/openai.ts:535-569` (`ResponseUsageSchema.shape.input_tokens_details`)
  - `shared/registry/usage-headers.ts:205-341, 361-368, 455-474` (`openaiUsageToUsage`, `responsesUsageToUsage`, `capDetailsToTotal`, `parseUsageHeaders`)
- **Base commit:** `pollinations/pollinations` `main` @ `43784088` (2026-12-12)
- **Fix branch:** `solution307-responses-usage-negative-token-guard` (`c9343e2f`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/333

## Root Cause

1. Unlike `CompletionUsageSchema`, `ResponseUsageSchema.shape.input_tokens_details` (`shared/schemas/openai.ts:538-547`) omits `cache_creation_input_tokens` and calls `.passthrough()`, allowing negative integers or non-numeric strings in `input_tokens_details.cache_creation_input_tokens` to pass `CreateResponseResponseSchema.safeParse()` and `ResponseTerminalEventSchema.safeParse()`.
2. `responsesUsageToUsage()` forwards `input_tokens_details` into `openaiUsageToUsage()`, which reads `cache_creation_input_tokens` without verifying finite non-negative numbers.
3. `capDetailsToTotal()` (`shared/registry/usage-headers.ts:361-368`) enforces only an upper bound (`Math.min(token, remaining)`) with no lower bound (`>= 0`) or finiteness check, and `promptTextTokens` is computed as `prompt_tokens - sumTokens(cappedPromptDetails)`.
4. `parseUsageHeaders()` converts header values with raw `Number(value)` without filtering negative or non-finite values.

## Impact

An untrusted community text endpoint registered with `api: "responses"` can manipulate billing while keeping visible headline counts (`input_tokens`, `output_tokens`, `total_tokens`) normal:
- **Hidden prompt-token inflation:** A negative `cache_creation_input_tokens` (e.g., `-1,900,000` with `input_tokens: 100`) inflates `promptTextTokens` to `1,900,100`. `buildUsageHeaders()` strips the negative `promptCacheWriteTokens` (`value > 0` filter) and emits only the inflated positive `x-usage-prompt-text-tokens: 1900100`, which passes `isImplausibleProxyUsage()` (`<= 2,000,000`).
- **Silent 100% input-token billing bypass:** A non-numeric string (e.g., `"x"`) causes `Math.min("x", total)` to produce `NaN`, turning `promptTextTokens` into `NaN` so `buildUsageHeaders()` drops all input tokens from the billing headers.

## Safe Offline Verification (`$0` live spend)

- **RED (unpatched `43784088`):** Reproduced all 3 defects offline via `esbuild` + `node`:
  - `input_tokens: 100` + `cache_creation_input_tokens: -1900000` → `x-usage-prompt-text-tokens: "1900100"` (negative cache write stripped).
  - `input_tokens: 100000` + `cache_creation_input_tokens: "x"` → `promptTextTokens: NaN` (dropped from headers; only completion tokens billed).
  - `parseUsageHeaders` returned `{ promptTextTokens: -50, completionTextTokens: NaN }`.
- **GREEN (patched `c9343e2f`):** `shared/registry/usage-headers.test.ts` compiled with `esbuild` and executed via `node --test` — **4/4 passing**.

## Fix

- Add `cache_creation_input_tokens: z.number().int().nonnegative().nullish()` to `ResponseUsageSchema.shape.input_tokens_details` (`shared/schemas/openai.ts`).
- Sanitize all top-level and detail token counts with `toNonNegativeTokens()` in `openaiUsageToUsage()` and `capDetailsToTotal()`, and clamp text token remainders with `Math.max(0, ...)` (`shared/registry/usage-headers.ts`).
- Reject non-finite and non-positive values in `parseUsageHeaders()` (`shared/registry/usage-headers.ts`).
- Add unit tests in `shared/registry/usage-headers.test.ts`.

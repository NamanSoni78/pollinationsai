# Issue 241: Step-1 Search Generation Unbilled When `vercelSearch` Fails on Empty Content or Step-2 Error

- **Severity:** High (Billing Bypass — 0-pollen consumption of paid upstream search + LLM spend)
- **Component:** `gen.pollinations.ai/src/text/vercelSearch.ts`
- **Base Commit:** `upstream/main` `15c191d`
- **Fix Branch:** `solution241-vercel-search-step1-billed-usage` (`66599af`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/261

## Root Cause
In `gen.pollinations.ai/src/text/vercelSearch.ts:81-105`, the two-step search pipeline runs a paid Step-1 search completion (`searchUsage`), then either throws an `UpstreamError` (`502`) when the response content is empty or proceeds to Step 2 (`genericOpenAIClient` + `requireUsage`). Previously, Step-1 `searchUsage` was only combined with Step-2 usage after Step 2 succeeded — neither the empty-content `502` throw nor Step-2 failures attached `billedUsage` to the thrown error, causing the billing middleware to charge `0` pollen even though real upstream Step-1 tokens and search calls were consumed.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) with regression tests in `gen.pollinations.ai/test/vercel-search-billing.test.ts`:
- Verified Step-1 `searchUsage` is converted via `openaiUsageToUsage(...)` immediately after Step 1 completes.
- Verified `billedUsage: step1BilledUsage` is attached to the thrown `UpstreamError` both on empty-content `502` and on Step-2 client/usage failures.

## Remediation
- Converted Step-1 `searchUsage` via `openaiUsageToUsage(...)` right after Step 1 succeeds and attached `billedUsage: step1BilledUsage` on empty-content `502` `UpstreamError` and on Step-2 `genericOpenAIClient` / `requireUsage` failures in `gen.pollinations.ai/src/text/vercelSearch.ts`.
- Added regression tests in `gen.pollinations.ai/test/vercel-search-billing.test.ts`.

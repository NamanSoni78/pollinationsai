# Issue 296 (PR #328) — `apps/mama-barbara`: Missing Fetch Timeouts, Redirect Policy, and Unbounded Response Reads in Shared Durable Object

- **Severity:** Medium–High (shared 128 MiB DO isolate hang / OOM DoS affecting all hosted users)
- **Affected File:** `apps/mama-barbara/mama.ts`
- **Fix Branch:** `solution296-mama-barbara-fetch-timeouts-and-bounded-reads` (`d4c71a3`)
- **Fork PR:** https://github.com/NamanSoni78/pollinationsai/pull/328

## Root Cause
All users share a single `Mama` Durable Object (`env.MAMA.getByName("mama")`). While `envd.ts` and `index.ts` were previously hardened, every outbound `fetch()` call in `mama.ts` (`tg()`, `gen()`, `signIn()`, `botLinkView()`, and `setPhoto()`) lacked `AbortSignal.timeout`, lacked `redirect: "error"`, and buffered `.json()`, `.text()`, or `.blob()` responses without byte limits (and `setPhoto()` omitted an `ok` status check).

## Defensive Fix
- Added `readBoundedBytes()`, `readBoundedText()`, and `fetchBoundedJson()` enforcing `AbortSignal.timeout(15_000)` (`30_000` for `setPhoto()`), `redirect: "error"`, `Content-Length` pre-checks, and incremental `ReadableStream` byte caps (`1 MiB` for API JSON/text, `5 MiB` for `setPhoto()`) with immediate `reader.cancel()` on overflow.
- Added `photoRes.ok` validation and body cancellation on non-2xx responses in `setPhoto()`.

## Offline Verification
- `tsx --test apps/mama-barbara/mama.test.ts`: **6/6 passing** (`$0` live spend), including a regression test verifying `AbortSignal`, `redirect: "error"`, and early stream cancellation on oversized responses.

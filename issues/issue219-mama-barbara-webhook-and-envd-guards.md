# Issue 219 — `apps/mama-barbara`: Non-Constant-Time Webhook Secret Check, Unbounded Webhook Body Read, and Unvalidated/Unbounded `envd.ts` RPC Client

- **Severity:** High (Availability / Worker OOM DoS & host-redirection risk on the single Durable Object holding all Mama Barbara users' Pollinations API keys)
- **Affected:** `apps/mama-barbara/index.ts` (`fetch`) and `apps/mama-barbara/envd.ts` (`runInBox`) at upstream `pollinations/pollinations` HEAD `c936d1f`
- **Fix branch:** `solution219-mama-barbara-webhook-and-envd-guards` (based on `upstream/main` `c936d1f`)
- **PR:** fork [#254](https://github.com/NamanSoni78/pollinationsai/pull/254)

## Root Cause

1. **Webhook ingress (`apps/mama-barbara/index.ts`):** `x-telegram-bot-api-secret-token` was compared with non-constant-time `!==` instead of `shared/secret-equal.ts`, and the webhook body was parsed via unbounded `await request.json()`.
2. **Sandbox RPC client (`apps/mama-barbara/envd.ts`):**
   - `box.sandboxID` and `box.domain` were interpolated directly into `https://49983-${box.sandboxID}.${box.domain || "e2b.app"}/process.Process/Start` without validation, allowing malformed values to redirect a request carrying `x-access-token`.
   - `fetch(...)` had no `AbortSignal.timeout` and no `redirect: "error"` policy.
   - `await res.arrayBuffer()` and `await res.text()` buffered unbounded response bodies inside the single shared Durable Object isolate (128 MB limit), risking isolate OOM for all users.
   - The Connect-RPC frame parser did not verify `at + 5 + length <= body.length` before slicing and parsing frames.

## Offline Verification (Unit Tests, $0 Live Spend)

- **RED on pristine `c936d1f`:** `runInBox({ sandboxID: "abc.evil.com#", domain: "e2b.app", envdAccessToken: "tok_secret" }, ...)` issued an outbound `fetch()` to `https://49983-abc.evil.com#.e2b.app/process.Process/Start` with no `AbortSignal` and no byte cap.
- **GREEN on `solution219-mama-barbara-webhook-and-envd-guards`:** `apps/mama-barbara/mama.test.ts` passes **6/6** offline — malformed `sandboxID`/`domain` reject before `fetch()`, oversized streams cancel early at the 4 MiB ceiling (`cancelled === true`), `redirect: "error"` and `AbortSignal` are enforced, and truncated Connect-RPC frames fail closed.

## Fix

- Replaced `!==` with `secretEqual` (`shared/secret-equal.ts`) and added a 1 MiB streaming body cap (`413` on overflow, `400` on invalid JSON) in `apps/mama-barbara/index.ts`.
- Added strict regex validation for `sandboxID` and `domain`, `redirect: "error"`, `AbortSignal.timeout(60_000)`, streaming byte caps (4 MiB response / 16 KiB error) with `reader.cancel()`, and Connect-RPC frame bounds checking in `apps/mama-barbara/envd.ts`.
- Added regression test coverage in `apps/mama-barbara/mama.test.ts`.

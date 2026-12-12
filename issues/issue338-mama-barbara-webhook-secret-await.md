# Issue 338 — Upstream PR #22062 amendment: the webhook secret comparison is imported under a wrong name and unawaited (silent auth-bypass hazard), and `redirect: "error"` is fatal at Workers runtime

- **Severity:** High (prevents a silent webhook auth bypass and a runtime-fatal fetch mode from landing upstream via our own PR)
- **Affected:** `apps/mama-barbara/index.ts` (PR #22062 head `8f4b86098` — imports `secretEqual`, calls it unawaited), `apps/mama-barbara/envd.ts` (`redirect: "error"`), `shared/secret-equal.ts` (exports only `secretEquals`, async)
- **Base:** upstream PR #22062 head `8f4b86098` (off `main` @ `4378408`); mirror branch `pr22062-base` pushed to the fork so this PR's diff shows only the amendment
- **Fix branch:** `solution338-mama-barbara-webhook-secret-await` (`5d5faaaa0`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/389

## Root Cause

Upstream PR #22062 ("fix(mama-barbara): constant-time webhook auth, body cap, and envd host/timeout/byte/frame guards" — the fix of fork issue #219) carries two defects at its head:

1. **Wrong import name + missing await.** `shared/secret-equal.ts` exports only `secretEquals` (an **async** function returning `Promise<boolean>`) — verified live: `Object.keys(await import('./shared/secret-equal.ts'))` = `['secretEquals']`. The PR imports `secretEqual` (non-existent → the branch does not even typecheck), and calls it unawaited:
   ```ts
   if (request.method !== "POST" || !provided || !secretEqual(provided, expected)) {
   ```
   The latent hazard: a maintainer (or a bot) applying the mechanical name-only fix — swapping the import to `secretEquals` without adding `await` — produces code that compiles and then **silently authorizes every secret token**: an unawaited Promise is always truthy, so `!secretEquals(...)` is always `false`, and the 404 gate never triggers for any POST carrying a non-empty (wrong) token. Full webhook auth bypass on `mama-barbara` (the DO that drives Telegram-controlled paid agents).
2. **`redirect: "error"` is illegal in Workers fetch.** `envd.ts` passes `redirect: "error"`, which Cloudflare Workers' fetch rejects at request time (`TypeError: Invalid redirect value, must be one of "follow" or "manual" ("error" won't be implemented since it does not make sense at the edge; use "manual" and check the response status code)` — observed today against the real workerd runtime while verifying issue 335's fix). Every `runInBox` call would throw in production; the PR's own tests pass only because they mock `globalThis.fetch` and never exercise the redirect mode.

## Safe Offline Verification ($0 live)

- Export mismatch: direct module import shows `secretEqual` absent, `secretEquals` present and async.
- New regression test (`node --test apps/mama-barbara/mama.test.ts`): wrong secret → `false`, exact secret → `true`, missing → `false` via the extracted `webhookAuthorized()`; plus the hazard documentation — the unawaited `secretEquals("wrong-token", expected)` is **truthy** (the Promise object) while awaited it is `false`.
- Suite: **7/7** green (envd test's redirect assertion updated to `"manual"`).
- Bounty key unused; no Telegram traffic; strictly offline.

## Fix

- Extract `webhookAuthorized(request, expected)` into `apps/mama-barbara/webhook-guard.ts` (no `cloudflare:workers` imports, so the auth path is testable under node:test) with the **awaited** `secretEquals` comparison; `index.ts`'s fetch handler delegates to it.
- `envd.ts`: `redirect: "manual"` — a 3xx surfaces as a non-ok response and fails closed through the bounded error read.

**Note for upstream:** when PR #22062 merges, this amendment can be re-based onto it directly (the issue-305 re-land pattern). The `secretEqual`/`secretEquals` typo class is exactly the "name-only fix" hazard the worklog has flagged since Round 137.

# Issue 230 — Unbounded pre-auth webhook body & missing key-fetch deadline in GitHub secret scanning route

- **Severity:** High (unauthenticated Worker memory DoS before signature verification + unbudgeted key-fetch hang)
- **Affected (HEAD `c936d1f8`):**
  - `enter.pollinations.ai/src/routes/github-secret-scanning.ts:44-56, 90-100`
- **Fix branch:** `solution230-github-secret-scanning-body-and-fetch-caps` (`c14523eb`, off `origin/main` `c936d1f8`) — fork PR [#255](https://github.com/NamanSoni78/pollinationsai/pull/255)

## Root cause

`POST /api/webhooks/github-secret-scanning` is mounted unauthenticated in `enter.pollinations.ai/src/api.ts` with no `bodyLimit` middleware and calls `await c.req.text()` before verifying the GitHub signature. In addition, `getGithubPublicKey()` calls `fetch(GITHUB_KEYS_URL)` with no `AbortSignal.timeout` and does not cancel `response.body` on non-OK status.

## Safe offline verification ($0 live spend)

Offline `node --test` (`test_219.mjs`): **RED on `c936d1f8`** (no `bodyLimit`, no `AbortSignal.timeout`, no body cancel) → **GREEN on `c14523eb`**.

## Fix

Added a 256 KiB `bodyLimit` middleware on `/github-secret-scanning` before `c.req.text()`, added `AbortSignal.timeout(10_000)` to `fetch(GITHUB_KEYS_URL)`, and cancelled `response.body` on `!response.ok`.

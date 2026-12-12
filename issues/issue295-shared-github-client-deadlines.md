# Issue #295 — shared GitHub Client Family: No Fetch Deadline, No Redirect Pinning, Unbounded Error-Body Reads on Credential-Bearing Calls

- **Severity:** Medium (availability of the shared enter control-plane; credential-redirect hardening)
- **Target:** `shared/github/{client.ts,app-auth.ts}`
- **Base Commit:** `upstream/main` `4378408810`
- **Fix Branch:** `solution285-shared-github-client-deadlines` (`e41740eb53`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/315

## Root Cause

Every credential-bearing fetch in the shared GitHub client family is issued with neither `AbortSignal.timeout` nor `redirect: "manual"`:

1. `shared/github/client.ts` — `graphql()` (~:12-20, `Authorization: token <installation token>`) and `rest()` (~:38-48, added 2026-12-11 by `68f04b7475`): plain `fetch(`${GITHUB_API}/graphql`)` / `fetch(`${GITHUB_API}${path}`)`, default redirect-following, and unbounded `res.text()`/`res.json()` on both error and success paths.
2. `shared/github/app-auth.ts` — `appJsonGet()` (~:152-159) and the installation-token mint `getInstallationToken()` (~:213-229, POST `/app/installations/<id>/access_tokens` carrying `Authorization: Bearer <app JWT>`): same shape.

These are the shared core of the quest/reward-attestation path: authenticated `POST /api/account/quests/check` fans out ~11+ of these fetches per evaluation (github-contributions `:480,565,575,751,783,799`), plus the key-creation path (`account.ts:2195`) and the co-author payout (`68f04b7475`). A stalled/never-answering api.github.com (GitHub partial outage, TCP blackhole — a recurring real-world condition) pins each request indefinitely, and concurrent requests pile pinned subrequests onto the enter control-plane worker that also serves auth, keys, and Stripe/OAuth traffic. Default redirect-following can carry the `Authorization` header onward to a redirect destination. The repo's own adjacent code already applies the standard (`quest-leaderboard.ts:181` uses `signal: AbortSignal.timeout(30_000)` on the same class; `client-metadata.ts:46-51` uses `redirect: "manual"` + 5 s).

## Safe Offline Verification

- **RED (unpatched `4378408810`):** isolated esbuild+Node tests (audit harness, `$0` live spend): `rest()` and `graphql()` fetch inits carry `signal === undefined` and `redirect !== "manual"` while holding `Authorization: token …`; `getInstallationToken()` issues both fetches with no signal and default redirect; with a never-settling fetch the call is still pending after 300 ms.
- **GREEN (patched `e41740eb53`):** new suite `enter.pollinations.ai/test/github-client-hardening.test.ts` (6 vitest tests, workers pool, real RSA keypair + signed JWT, mocked fetch): `graphql()`/`rest()`/both app-auth fetches pass a deadline `signal` + `redirect: "manual"`; a 3xx surfaces as a failure instead of being followed; error bodies are capped (small body passes through for diagnosis, >4 KiB dropped wholesale, message bounded); a never-settling fetch rejects at the real 10 s deadline (the one assertion that proves the signal fires rather than merely exists).
- **Regression:** `test/referral.test.ts` 27/27 and `test/quests.test.ts` 58/58 green.
- **`tsc --noEmit`:** zero errors in the changed files (remaining errors are the pre-existing unbuilt `@pollinations/ui` baseline, unrelated).
- **Live API spend:** `$0`.

## Remediation

- `graphql()` + `rest()`: `signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS = 10_000)` + `redirect: "manual"`; error-path body reads capped at 4 KiB via the existing shared `readResponseText` helper (`shared/response-bytes.ts`), oversized/unreadable bodies dropped (`res.body?.cancel()`) and surfaced as `<error body unavailable>`.
- `appJsonGet()` + `getInstallationToken()`: same 10 s deadline + `redirect: "manual"` + capped error bodies.

## Sibling coordination (same family, already delivered by concurrent sessions)

The enter-side members of this fetch family are covered by sibling fixes and are deliberately NOT duplicated here: `enter/src/services/discord.ts` `fetchMemberRoles` → `solution261-enter-discord-and-receipts-fetch-hardening`; `github-profile.ts` pagination fetches → `solution264-github-profile-quest-pagination-timeout-and-drain`; `routes/referral.ts` Tinybird ingest → `solution265-enter-tinybird-analytics-fetch-timeouts-and-drain`. This issue/PR pins the shared core those routes all call through. No sibling branch touches `shared/github/` (verified against all fork solution branches ≥258). New.

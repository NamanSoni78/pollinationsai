# Issue 313: Quest Leaderboard Tinybird Ingest Missing `redirect: "error"`, Response Cap & Body Cancel

- **Severity:** Medium–High
- **Affected Files:** `enter.pollinations.ai/src/routes/quest-leaderboard.ts`
- **Fix Branch:** `solution313-quest-leaderboard-tinybird-redirect-and-body-cap` (`ec376b8`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/350

## Root Cause
In `copyRewardsToTinybird()`, the authenticated `POST` to Tinybird (`Authorization: Bearer ${env.TINYBIRD_INGEST_TOKEN}`) omitted `redirect: "error"`, read `response.json()` with no byte ceiling, and never canceled `response.body` on non-2xx responses or parse failures (leaking Worker subrequest sockets across paged cron runs).

## Offline Verification
- `esbuild` transpile + `node --test` (`1/1` passing) verifying `redirect: "error"`, 64 KiB `readResponseText()` cap, and `finally` body cancellation (`/usr/bin/bash` live spend).

## Fix
- Added `redirect: "error"`, bounded 64 KiB `readResponseText()` before `JSON.parse`, and `finally { await response.body?.cancel().catch(() => {}); }` in `copyRewardsToTinybird()`.

# Issue #324: Daily KPI Snapshot Job — All Ten GitHub/Discord Fetches Run Without a Deadline and Follow Redirects with the Actions Token Attached

- **Severity:** Medium (scheduled-job availability/data-integrity: a single stalled connection kills that day's KPI row permanently; CI-fetch-deadline class accepted by this operation — #278 keepalive, #279 model-evals, #280 data-sync)
- **Affected:** `operations/dashboards/kpi/scripts/snapshot-github.mjs` (the `github()` helper :13-30, the repo-stars fetch :64-66, and the Discord-invite fetch :109-111 at base), run nightly by `.github/workflows/data-snapshot-github-stars.yml` (`cron: "17 0 * * *"`, `permissions: contents: write`, `timeout-minutes: 5`)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution324-kpi-snapshot-fetch-deadlines` (`e80622eb2a`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/372
- **Dedup:** #250 (`solution250-kpi-worker-weeks-bounds-and-fetch-timeouts`) covers only `worker/kpi.ts` + `worker/index.ts` + `test/worker-bounds.test.ts` — verified via the actual branch diff; #278/#279/#280 cover app-management/model-evals/data-sync scripts; the same repo's `check-tinybird-contract.mjs` already uses `AbortSignal.timeout(30_000)`; live `git ls-remote --heads` before push: no sibling branch touches `scripts/snapshot-github.mjs`.

## Root Cause

Every network call in the scheduled ingestion script — the shared `github()` helper (ref lookup, refs POST, contents GETs ×3, issues pagination, contents PUTs ×3) plus the two direct fetches (repo stars, Discord invite) — omits `AbortSignal.timeout(...)`, and follows redirects with `Authorization: Bearer ${GH_TOKEN}` attached.

## Impact

Any of the ten fetches stalling — runner-side DNS/TCP blackhole, a hung proxy, an API connection that never answers — leaves the module's top-level `await` pending forever; the job burns its whole 5-minute workflow timeout and is killed, so that day's `github-stars.json` / `discord-members.json` row is never recorded (the script writes one row per date — a missed day is permanently absent from the KPI series) and paid runner minutes are wasted. No credential or data exposure beyond what GitHub/Discord themselves cap; a GitHub 3xx would additionally repeat the Actions token to wherever the redirect lands.

## Safe Repro (deterministic offline; $0 live spend)

Audit-harness probe (`node --test`, `globalThis.fetch` fully mocked, no network):

- **RED on unpatched `437840881`:** "10 of 10 fetches had no AbortSignal (missing fetch deadline)" — enumerating all ten call paths (`git/ref/heads/kpi-data`, `/repos/...` stars, `contents/github-stars.json` GET+PUT, `/issues`, `contents/github-app-submissions.json` GET+PUT, `/api/v10/invites/k9F7SyTgqn`, `contents/discord-members.json` GET+PUT); with a first fetch that never settles, the module import was still pending after 500 ms (the concrete hang leg).
- **GREEN with the fix:** new regression test in `operations/dashboards/kpi/test/github-snapshot.test.js` asserts every fetch call carries an `AbortSignal` and `redirect: "manual"`; the legacy "no options on the invite leg" assertion was updated to its real intent (no `headers` — no token leak to Discord).

## Fix

All three call sites (helper + stars + invite) now pass `signal: AbortSignal.timeout(15_000)` and `redirect: "manual"`, mirroring the sibling CI-script hardening family.

## Tests

Full kpi vitest dir **66/66** (7 files) green with the fix; `node --check` clean.

# Issue 310: Unauthenticated External PR/Issue DoS Against `Repo / Weaver` Workflow (Unhandled `date.fromisoformat` & `E2BIG`)

- **Severity:** Medium–High
- **Base Commit:** `43784088` (`upstream/main`)
- **Affected Files:** `apps/agents/weaver/organizer.py` (lines 298–308), `apps/agents/weaver/run.sh` (lines 8–18)
- **Fix Branch:** `solution280-weaver-invalid-date-and-event-file` (`02b7106d`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/336

## Root Cause
1. `deadline_near()` in `apps/agents/weaver/organizer.py` matches `^🕒 (\d{4}-\d{2}-\d{2}) \|` and calls `date.fromisoformat(match.group(1))` without catching `ValueError`. An external draft PR titled e.g. `🕒 0000-00-00 | ...` crashes `pull_request_target` after spending classification tokens and persistently fails the daily `schedule` cron run because `"0000-00-00" <= $cutoff` holds lexicographically.
2. `organize()` in `apps/agents/weaver/run.sh` passes the entire `gh api` JSON payload via the `GITHUB_EVENT` environment variable, hitting Linux's 128 KiB `MAX_ARG_STRLEN` (`E2BIG`) limit on large issues/PRs even though `organizer.py` already supports `WEAVER_EVENT_PATH`.

## Safe Verification (Offline Unit Tests)
Verified offline with `bash -n apps/agents/weaver/run.sh` and `python3 -m unittest apps/agents/weaver/test_organizer.py` (`28/28` passing):
- Malformed dated draft titles (`0000-00-00`, `2026-02-31`, `2026-99-99`) return `False` from `deadline_near()` without raising `ValueError`.
- Stubbed `gh` returning a >150 KiB JSON payload runs through `run.sh` via `WEAVER_EVENT_PATH` without `E2BIG`.

## Fix
Wrapped `date.fromisoformat()` in `try/except ValueError: return False` in `organizer.py`, and updated `organize()` in `run.sh` to stream `gh api` output to a `mktemp` file (cleaned up via `trap ... RETURN`) passed through `WEAVER_EVENT_PATH`.

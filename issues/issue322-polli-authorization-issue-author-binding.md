# Issue 322 — CI Authorization Bypass on `issues.assigned` (Missing Issue Author Binding)

- **Severity:** High
- **Target:** `.github/scripts/polli-authorization.mjs` (invoked by `.github/workflows/repo-polli-assistant.yml`)
- **Base commit:** `upstream/main` (`43784088`)
- **Branch:** `solution317-polli-authorization-issue-author-binding` (`14937e6e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/361

## Root Cause
`authorizePolli()` validated only `event.sender.id` against `WRITE_USER_IDS`, while `commandTarget()` accepted `issues` events with `action` in `["opened", "assigned"]` and extracted `!polli` / `!askpolli` commands from `event.issue.title` and `event.issue.body` without verifying `event.issue.user.id`. When a maintainer assigned an external contributor's issue whose title or body contained a `!polli` command, `event.sender.id` belonged to the maintainer, allowing untrusted issue content to trigger write-privileged CI automation.

## Safe Offline Verification
- Verified via isolated unit tests in `.github/scripts/polli-authorization.test.mjs` using synthetic GitHub webhook event payloads (`issues.assigned` with maintainer `sender.id` and untrusted `issue.user.id`, and `issues.opened` with mismatched `issue.user.id` / `sender.id`).
- Command: `node --test .github/scripts/polli-authorization.test.mjs` -> `8/8` passing (`$0` live spend).

## Fix
- Require a valid `event.issue?.user?.id` on `issues` events (`opened` and `assigned`).
- On `issues.opened`, require `event.issue.user.id === event.sender?.id`.
- On `issues.assigned`, require `WRITE_USER_IDS.has(event.issue.user.id)` in addition to `event.sender.id`.
- Added regression unit tests covering both cases in `.github/scripts/polli-authorization.test.mjs`.

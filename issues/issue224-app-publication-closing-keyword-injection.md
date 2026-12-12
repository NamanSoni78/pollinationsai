# Issue 224: App-Publication PR Closing-Keyword Injection Allows Unauthorized Issue Closure & Quest Payout Attribution

- **Severity:** Critical
- **Affected Files:**
  - `operations/app-management/ingestion/submission.js` (`clean`, `validateSubmission`)
  - `operations/app-management/ingestion/run-publication.sh` (`catalog`, `queue`)
  - Downstream payout consumer: `enter.pollinations.ai/src/services/quests/groups/github-contributions.ts`
- **Fix Branch:** `solution224-app-publication-closing-keyword-injection` (`e6bb094`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
`submission.js`'s `clean()` only strips ``[|`<>]`` and control characters, preserving `#` and GitHub closing keywords (`Fixes #N`, `Closes #N`, `Resolves #N`) as well as full GitHub issue URLs inside `name`, `description`, `appUrl`, and `repoUrl`. `run-publication.sh` then interpolates `$APP_NAME`, `$APP_URL`, and `$APP_DESCRIPTION` verbatim into the commit message and auto-merged (`--auto --squash`) PR body alongside `Co-authored-by: ${ISSUE_AUTHOR}`.

## Impact
An approved app submission whose name, description, or URL includes a closing keyword targeting an arbitrary repository issue (including open `QUEST` bounty issues) causes GitHub to link and close that issue on auto-merge with the submitter listed as co-author, enabling unauthorized issue closure and fraudulent quest reward attribution.

## Fix
1. Added `hasClosingReference()` in `operations/app-management/ingestion/submission.js` and enforced rejection in `validateSubmission()` for `name`, `description`, `appUrl`, and `repoUrl` (checking both raw and percent-decoded strings).
2. Added `sanitize_pr_text()` in `operations/app-management/ingestion/run-publication.sh` to neutralize `#<digits>` (inserting a zero-width space) and redact `github.com/<owner>/<repo>/issues/<digits>` URLs before interpolating `$APP_NAME`, `$APP_URL`, and `$APP_DESCRIPTION` into `git commit` and `gh pr create`, while keeping the trusted `$FIXES` trailer intact.

## Offline Verification
- Verified with Node 24 (`test_218.mjs`) and `bash -n`:
  - **Before (RED):** `validateSubmission` accepted `"Cool App Fixes #9999"`, `"closes #15600"`, and percent-encoded URL closing keywords.
  - **After (GREEN):** All closing-keyword variants are rejected, legitimate submissions (including benign `#` usage such as `"C# Studio #1"` and valid `quest: "15600"`) pass, and `sanitize_pr_text` neutralizes `#9999` and GitHub issue URLs.
- **Live-probe spend:** `$0` (strictly offline).

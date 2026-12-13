# Issue 359: App-Publication Name Link-Swap + Unguarded URL Fields in the Auto-Merged Catalog PR and README

- **Severity:** High (repo-integrity/phishing on the flagship README + auto-merged catalog PR; unauthorized-adjacent to the issue-224 closing-keyword class)
- **Affected Files:**
  - `operations/app-management/ingestion/submission.js` (`clean`, `validateSubmission`)
  - `operations/app-management/ingestion/run-publication.sh` (`queue` printf: `- Adds [%s](%s) to %s…`)
  - `operations/app-management/update-readme.js` (`appLink`: `[${label}](${url})` in the README top-10 recent-apps table)
- **Fix Branch:** `solution359-app-name-link-swap-and-url-guards` (`1d7f1a6f6`)
- **Fork PR:** [#420](https://github.com/NamanSoni78/pollinationsai/pull/420)
- **Base Commit:** `origin/main` (`f058a5f3d` — after upstream landed #22252 and closed #22192 unmerged)
- **Relationship to filed issues:** distinct from issue 224's closing-keyword class (no closure involved — this is a link-integrity swap); the URL-field guard is the completion of the class #22252 partially landed (name/description only) and that #22192 (closed unmerged) would have covered.

## Root Cause

1. **Name link-swap.** `clean()` strips `[` but not `]` from submission fields. The publication templates interpolate the app name inside a markdown link: `run-publication.sh` builds the auto-squash-merged catalog PR body as `- Adds [${APP_NAME}](…)` and `update-readme.js` builds the README recent-apps cell as `[${emoji} ${app.name}](${url})`. A name containing `](` closes the template's `[` early, so `[Studio](https://evil.example) x](real-url)` renders `Studio` as an **attacker-controlled link** (arbitrary href) in the catalog PR body and the repo README's top-10 table on `main`. The name passes every gate at HEAD: no closing phrase, no shape check, and the AI-review + maintainer-label steps are soft controls over an inconspicuous raw string.
2. **Unguarded URL fields (module contract).** Upstream #22252's landed `CLOSING_REFERENCE` check covers only `name` and `description`. `validateSubmission` accepts `appUrl`/`repoUrl` values carrying issue-closing phrases (raw or percent-encoded) or markdown-breakout shapes (raw spaces, unmatched parentheses). In the current production flow these arrive pre-normalized by `normalizeUrl()` (fragment strip + space percent-encoding), which neutralizes the space/`#N` forms — but the module contract should not accept them at all, because the same fields feed the same `[name](url)` interpolation sinks.

## Safe Reproduction (isolated, $0, no GitHub state touched)

```js
// RED on pristine f058a5f3d (run in the repo):
// 1) link-swap: the crafted name passes parseSubmission + validateSubmission
//    and is interpolated into the template verbatim:
const sub = parseSubmission(BODY.replace("Sunflower Studio",
  "Studio](https://evil.example) x"));
sub.name === "Studio](https://evil.example) x";   // brackets survive clean()
validateSubmission(sub);                          // [] — no error
// printf then renders: [Studio](https://evil.example) x](real-url)

// 2) URL fields (module-level contract, 7/7 accepted at HEAD):
validateSubmission({...valid, appUrl: "x) fixes #123 (y"});         // accepted
validateSubmission({...valid, appUrl:
  "https://evil.com/x%29%20closes%20%23123"});                       // accepted
```

Full harness vectors: `x) fixes #123 (y`, `https://github.com/a/b) closes #123 (c`, full-issue-URL breakout, `?q=fixes #123`, percent-encoded form, unmatched-paren and raw-space shapes.

## Impact

- **Phishing/link-integrity violation on `pollinations/pollinations` README** (top-10 recent apps table, the repo front page) and the auto-merged catalog PR body: any approved app can point its name link at an arbitrary URL while rendering a legitimate-looking label.
- The auto-squash-merge (`gh pr merge --auto --squash`) means the injected markdown lands on `main` without a human reviewing rendered markdown.
- The URL-field gap is the uncompleted half of the closing-keyword class upstream started remediating with #22252: those fields are interpolated into the same body text GitHub parses for closing keywords.

## Fix

1. `clean()` strips both square brackets (`[` and `]`), neutralizing markdown link-closing constructs in every submission field (verified: the crafted name now parses as `Studio (https://evil.example) x` — plain text, link intact and pointing at the real URL).
2. `validateSubmission` extends the closing-phrase rejection to `appUrl` and `repoUrl` — raw **and** percent-decoded — and rejects markdown-breakout shapes there (raw spaces, unmatched parentheses). Balanced parentheses remain legal (GitHub markdown keeps them inside the link target).

## Verification

- **RED on pristine HEAD `f058a5f3d`:** 7/7 URL-field closing-phrase vectors accepted by `validateSubmission`; link-swap name passed `parseSubmission` + `validateSubmission` end-to-end (isolated Node runs, no live submission created).
- **GREEN on the fix branch:** `submission.test.js` 21/21 (7 new closing-phrase URL vectors, 4 breakout-shape vectors, link-swap neutralization assertion, balanced-parentheses control); `app` / `screenshot` / `duplicate-author` / `model-proxy` / `keepalive-screenshots` suites all green; `biome check` clean.
- **Live-probe spend:** $0 (offline only).

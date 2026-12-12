# Issue 321 — GitHub Actions Workflow Expression & `$GITHUB_OUTPUT` Delimiter Injection (`ci-pull-request-checks.yml`)

- **Severity:** High (CI command injection & step-output tampering in `pull_request` / `merge_group` workflows)
- **Affected:**
  - `.github/workflows/ci-pull-request-checks.yml:117-133` (`changed-files` static `files<<EOF` delimiter)
  - `.github/workflows/ci-pull-request-checks.yml:141-147` (`Run Biome on changed files` `${{ steps.changed-files.outputs.files }}` shell interpolation and unguarded `xargs`)
  - `.github/workflows/ci-pull-request-checks.yml:295-309` (`gen-files` static `files<<EOF` delimiter)
- **Base commit:** `pollinations/pollinations` `main` @ `43784088` (2026-12-12)
- **Fix branch:** `solution321-ci-workflow-expression-and-delimiter-guard` (`3bd88f69`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/367

## Root Cause

1. `Run Biome on changed files` interpolates `${{ steps.changed-files.outputs.files }}` directly inside a double-quoted bash `run:` command before piping to `xargs npx biome check --write --no-errors-on-unmatched` (without `-0` or `--`).
2. Both `changed-files` and `gen-files` write PR-controlled file paths into `$GITHUB_OUTPUT` using a hardcoded `EOF` delimiter (`files<<EOF`).

## Impact

PR-controlled filenames containing shell metacharacters, quotes, leading dashes, or newline-delimited `EOF` markers can break out of the double-quoted string to execute arbitrary commands in the `lint` job, inject Biome flags, or forge `$GITHUB_OUTPUT` step variables.

## Safe Offline Verification (`$0` live spend)

- Parsed patched `.github/workflows/ci-pull-request-checks.yml` with `yaml.safe_load` and asserted zero `${{ steps.changed-files.outputs.files }}` interpolations and zero static `files<<EOF` delimiters remain.
- Verified `git diff -z --diff-filter=d --name-only HEAD^1 HEAD` preserves filenames with spaces, quotes, and leading dashes verbatim as NUL-delimited entries.

## Fix

- Write NUL-delimited changed file lists to `$RUNNER_TEMP/biome-changed-files.nul` and `$RUNNER_TEMP/gen-changed-files.nul` instead of `$GITHUB_OUTPUT`, emitting only `any_changed=true|false` to `$GITHUB_OUTPUT`.
- Invoke Biome via `xargs -0 -r npx biome check --write --no-errors-on-unmatched -- < "$OUT_FILE"`.

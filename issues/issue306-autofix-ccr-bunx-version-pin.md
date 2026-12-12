# Issue 306 — Unpinned `bunx @musistudio/claude-code-router` executes live-resolved npm code inside the write-scoped, secrets-carrying POLLI auto-fix workflow

- **Severity:** High (npm supply-chain → arbitrary code execution with repo write scope + secret exfiltration on every maintainer-triggered auto-fix run; sibling-gap — the identical invocation is pinned in `repo-polli-assistant.yml`)
- **Affected (HEAD `4378408`):**
  - `.github/workflows/repo-auto-fix-polli-issues.yml:98` — `bunx @musistudio/claude-code-router start &` (**unpinned**)
  - Job context: `.github/workflows/repo-auto-fix-polli-issues.yml:14-25` — `permissions: contents: write, pull-requests: write, issues: write, id-token: write, actions: read` + `env: POLLINATIONS_TOKEN: ${{ secrets.PLN_GITHUB_AUTOPOLLY_KEY }}`; `:110-121` hands `anthropics/claude-code-action@v1` a GitHub App token that can commit, push, and open PRs
  - Secondary (same 5 lines): `:95` — `config.json` assembled by splicing `${POLLINATIONS_TOKEN}` into a quoted `echo` string (raw secret in a shell string; JSON corrupts on `"`/`\` in the key)
- **Fix branch:** `solution306-autofix-ccr-bunx-version-pin` (`f56245ec8e`, off `origin/main` `4378408`) — fork PR [#332](https://github.com/NamanSoni78/pollinationsai/pull/332)
- **Dedup:** no prior issue/branch/PR mentions `bunx`, `claude-code-router`, `musistudio`, or workflow supply-chain pinning anywhere in the 324-file ledger or WORKLOG (grep over `issues/` + `WORKLOG.md`). Closest families are #19 (autofix **untrusted-content** gate — different leg: that fixed *who may trigger*; this is *what code the trusted job executes*) and the pinned-fetch families (#129/#183/#232/#267 — provider endpoint pinning, unrelated). The MCP body-limit candidate returned by the same audit wave was killed as a duplicate of issue #160/#94 (fork PR #182 already the review surface) before filing.

## Root cause

`bunx`, like `npx`, resolves a package **live from the npm registry at run time** when no version is pinned and the package is not present in a manifest with a lockfile. `@musistudio/claude-code-router` appears in **no `package.json`** anywhere in the repository (verified: repo-wide grep), so the workflow executes whatever version npm serves at the moment a maintainer adds the `POLLI` label to an issue. The job that runs it holds repo-write permissions on contents/PRs/issues, `id-token: write`, the `PLN_GITHUB_AUTOPOLLY_KEY` secret in its environment, and a GitHub App token with commit/push/PR powers. A single future publish of that package — a hijacked maintainer account, a leaked npm publish token, a dependency-confusion rename — is arbitrary code execution with those powers on the next auto-fix run, including exfiltration of the secret and the app token.

The sibling workflow `repo-polli-assistant.yml:189-191` runs the **same package, pinned**, with the comment documenting both the security intent and a functional constraint:

```yaml
# Start router with Bun. Pinned: v3 replaced this flat config.json
# with a sqlite/UI-driven setup that has no headless equivalent.
bunx @musistudio/claude-code-router@2.0.0 start &
```

The pin was simply never carried to the auto-fix workflow when the allowlist/authorization hardening landed there. The v3 note matters functionally too: this workflow writes the flat v2 `config.json` that v3 no longer reads — the unpinned invocation is a time bomb even without an attacker.

## Safe repro (non-destructive, offline, $0 spend — no GitHub state touched)

| Check | Result on unpatched `origin/main` |
|---|---|
| `grep -E 'bunx [^ @]+ start' .github/workflows/*.yml \| grep -v '@[0-9]'` | exactly one hit: `repo-auto-fix-polli-issues.yml:98` |
| `bunx` invocations repo-wide | 2 total — the sibling at `repo-polli-assistant.yml:191` is pinned `@2.0.0`; this one is not |
| `@musistudio/claude-code-router` in any `package.json` / lockfile | absent (live npm resolution) |
| New CI guard `.github/scripts/bunx-pins.test.mjs` on pristine main | **RED — 3 failing assertions** naming `repo-auto-fix-polli-issues.yml:98` (unpinned), missing pin, missing `jq` build |
| Same suite on the fix branch | **GREEN — 4/4**; full maintenance-scripts suite **31/31** |

## Fix

1. **Pin the router:** `bunx @musistudio/claude-code-router@2.0.0 start &` — mirroring the sibling workflow's pin (same package, same flat-config compatibility).
2. **Build `config.json` with `jq -n --arg key "$POLLINATIONS_TOKEN"`** — the secret never lands in a shell string (no `-x` trace exposure, no JSON corruption), the exact pattern `repo-polli-assistant.yml:172-190` already uses.
3. **Regression guard:** `.github/scripts/bunx-pins.test.mjs` (auto-collected by the existing "Test maintenance scripts" CI suite: `node --test .github/scripts/*.test.mjs`). It asserts repo-wide that every `bunx` invocation in every workflow is either version-pinned or declared in a manifest `package.json`, that the auto-fix workflow pins the router, that the config is `jq`-built with no raw `${POLLINATIONS_TOKEN}` splice, and that the modified setup script still parses as Bash. This guard would have caught the gap when it was introduced and catches any future unpinned `bunx` in any new write-scoped workflow.

No behavior change on the pinned v2 package: same flat config content, same direct `gen.pollinations.ai` base URL, same startup wait. The maintainer-authorization gate (issue #19's untrusted-content hardening) is untouched.

# Issue 357 — Five privileged workflows still accept `workflow_dispatch` on **any branch** (the missed siblings of #22231's dispatch guards): a dispatch on an untrusted branch publishes a poisoned RunPod image to GHCR `:latest`, runs branch code with a SOPS-decrypted spend key, exchanges OIDC for Google access, or mints a write-capable app token

- **Severity:** High (CI supply chain: within #22231's own threat model — a compromised collaborator account or an in-repo malicious branch reaches production-adjacent privileges without opening a PR; the klein leg poisons the image GPU nodes pull)
- **Affected (upstream `95915e530f`, 2026-12-13) — the five workflows #22231 (`7e3ee05035`) left with a bare `workflow_dispatch:` trigger and no ref guard on their privileged jobs:**
  1. `.github/workflows/build-klein-runpod-image.yml:4` — job `build-and-push` publishes `ghcr.io/.../flux-klein-runpod:latest` (+ `:sha`); the push trigger is already main-only, but a dispatch on any branch builds **that branch's Dockerfile** and overwrites `:latest`, which RunPod GPU nodes pull
  2. `.github/workflows/evals-run-weekly.yml:13` — job `evals` SOPS-decrypts `PLN_GITHUB_EVALS_KEY` (the wave's own comment: "a pollinationsagent key with no model limit, on an account with around $20 in balance") and runs branch code with it (`contents: write`, `issues: write`)
  3. `.github/workflows/data-sync-search-console-tinybird.yml:7` — job `sync` exchanges GitHub OIDC for a Google service-account token and reads `TINYBIRD_SYNC_TOKEN`, with branch-controlled code
  4. `.github/workflows/repo-update-readme.yml:9` — job `update-readme` mints a write-capable app token (`POLLY_BOT_APP_ID`/`PRIVATE_KEY`) and opens an **auto-merged** PR
  5. `.github/workflows/data-snapshot-github-stars.yml:6` — job `snapshot` carries `contents: write` (has a repository guard but no ref guard)
- **Fix branch:** `solution357-workflow-dispatch-branch-guards` (`d147c78e97`, off `upstream/main 95915e530f`) — **PR:** [#418](https://github.com/NamanSoni78/pollinationsai/pull/418)
- **Dedup / lineage:** no ledger entry covers the dispatch-guard class (issue 306 is claude-code-action write surface; issue 19/321 are code-execution inside Polli jobs — different). #22231 fixed this exact class for ten workflows (the diff adds `if: github.ref == 'refs/heads/main'` variants across apps-update-metrics, deploy-legacy-caches, deploy-polli, deploy-portkey, deploy-website, docs-regenerate, monitor-infra-watch-heartbeat, news-* — even pinning evals' setup-sops in #22240 while leaving the dispatch itself unguarded); these five are the missed siblings, found by diffing the wave's own guard pattern against every `workflow_dispatch:` workflow.

## Root cause

`workflow_dispatch` names a `ref`, and privileged permissions/secrets attach to the job, not the branch: `POST /repos/{o}/{r}/actions/workflows/<file>/dispatches {"ref":"<branch>"}` executes branch code with the job's grants whenever a caller with write access names a non-main ref. The upstream's own fix covered ten files and stopped there — no test pins the class, so the five stragglers (three of them carrying the repo's strongest secrets) stayed open.

## Impact

- The klein leg is the sharpest: `flux-klein-runpod:latest` is what RunPod nodes pull — a dispatch from a compromised write-capable account silently swaps the fleet's image. The evals leg hands a $20-balance spend key to arbitrary branch code; the data-sync leg hands Google OIDC + a Tinybird write token; the readme leg hands a bot token that can auto-merge PRs to main.

## Safe offline verification ($0 live spend, deterministic)

- New `operations/monitoring/infra-watch/src/workflow-guards.test.js` (node:test, zero new dependencies): asserts each of the five files has a `workflow_dispatch:` trigger **and** carries the guard expression `github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'`. **RED on pristine** (no guard lines anywhere in the five), **GREEN on branch.**
- Wired into infra-watch's `npm test` chain, and the **Infra Watch CI job's path filter extended** (`.github/workflows/ci-pull-request-checks.yml:380-384`) from its four path prefixes to include `.github/workflows`, so any future workflow PR runs the guard test — a newly added unguarded privileged dispatch fails CI.
- All six edited YAML files parse clean (PyYAML); full infra-watch suite **52/52** green with the new test in the chain.

## Fix (fork PR #418)

Apply #22231's own mixed-trigger guard to each privileged job — scheduled runs always use the default branch and stay unaffected; dispatches require `refs/heads/main`:

```yaml
if: github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'
```

(data-snapshot-github-stars extends its existing `github.repository == 'pollinations/pollinations'` guard with the same parenthesized clause.) Push-triggered runs on klein are already main-only by the `branches:` filter. Below-gate sibling recorded: `6531795427`'s action-pinning stopped at `actions.lock`-covered workflows — `anthropics/claude-code-action@v1`, `oven-sh/setup-bun@v2`, `docker/login-action@v4`, `docker/build-push-action@v7` still float in write-capable workflows (adjacent to issue 306, stays owned there).

**Spend:** `$0` live (offline YAML + node:test; bounty key untouched).

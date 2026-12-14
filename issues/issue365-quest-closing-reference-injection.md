# Issue 365 — Quest-bounty first-pay injection: a closing reference edited into a merged PR's body after the merge collects the quest's bounty on the first check

- **Severity:** High (money-path payout theft: every open bounty quest's full reward — up to reward-50 — collectible with zero work by any contributor with a merged PR; works on both the live per-PR path and the pre-cutoff historical path)
- **Affected:** `enter.pollinations.ai/src/services/quests/groups/github-contributions.ts` at upstream `f211b184ad` (window `f058a5f3d5..50109186ad`, still live at HEAD): `prProposals` quest selection (`:1057-1059` unpatched — `closes` derived from `pr.closingIssuesReferences` at `:1014`), the earned guards (`:1048-1055` consult only prior reward rows), and the historical path (`mergedClosers` `:474-484` from the issue-side `closedByPullRequestsReferences`, feeding `historicalPrs` `:534-553` → `issueProposals`/`historicalCandidates`).
- **Fix branch:** `solution364-quest-closing-reference-injection-guard` (`1168f7464b`, off upstream `50109186ad`) — fork PR [#432](https://github.com/NamanSoni78/pollinationsai/pull/432) (**MERGED** into fork main `6820f2db`). *Renumber note (round-3 convention): the branch keeps its pushed name; issue 364 was claimed concurrently by the sibling reference-audios-cap completeness delivery (fork PRs #430/#431) — this finding is filed as 365.*
- **Dedup:** issue 116 (quest PR payout re-arm) covers only the **post-payout** window — its marker fix and upstream #21444's url guard both write state only after a first payment, so a PR never quest-checked has no row to block the injection; issue 364 is the unrelated reference-audios cap gap; issues 103/197/233/264/313/352 are other quest surfaces (D1 fullscan / Discord keys / delete-recreate legacy keys / profile pagination / leaderboard redirect / refund blindness); the promo-code race and preflight-lightweight classes are the recorded below-gate set. Sibling rounds 170–174 adjudicated #21444 itself CLEAN for its own scope ("quest payouts url-keyed with idempotency") — the first-check window was not covered by any session.

## Root cause

GitHub derives a merged PR's `closingIssuesReferences` — and the issue-side `closedByPullRequestsReferences` — from the **current parse of the PR body**, and the PR author can edit their own merged PR's body at any time. The quest payout path trusts that parse:

1. **Live path:** a merged PR that closed nothing at merge time has **no prior reward row** (the default-`$5` row is only written by a check that processes it, and the only automatic check — API-key creation — evaluates just the ACCOUNT_SETUP group). The author edits the merged PR's body to `Closes #<open-bounty-quest>` and triggers their **first** quest check (`POST /account/quests/check`). The injected quest is selected (highest bounty in `closes`), and the full reward is recorded under `github:issue:N` with the PR's url — **claimable immediately**.
2. **Historical path (pre-cutoff PRs, merged before `REWARDS_START` 2026-11-05):** the same edit puts the PR into the quest issue's `closedByPullRequestsReferences`; `mergedClosers` → `historicalPrs` (early ⇒ payees = `[author]`) → `issueProposals` pays the full single-winner bounty, or `historicalCandidates` pays the per-PR amount for `rewardPerPr` quests.

Neither #21444's url guard nor the fork's issue-116 marker fix can cover this window: both only write per-PR state **after a first payment**.

## Live premise verification (first-hand, GitHub, 2026-12-14)

The class rests on one external fact — post-merge body edits re-enter the closing references — proven this round by a labeled experiment on the fork (issues temporarily enabled via repo settings, all artifacts labeled `[PROBE-ARTIFACT]`, closed/deleted, `has_issues` restored to `false`):

1. Merged an empty-commit PR (#428, body without closing keywords) into fork main → `closingIssuesReferences` = `[]`.
2. Edited the merged PR's body to add `Closes #427` → **`closingIssuesReferences` immediately lists #427** (state OPEN) — live re-parse confirmed. Removing the keyword empties the field again (removal direction confirmed too).
3. The issue itself is never closed and **no `ClosedEvent` is ever created** — the post-merge reference is inert on the issue timeline (exactly one `CrossReferencedEvent` with `willCloseTarget: false`, deduped on re-add).

Corroborating repository-wide observations (read-only GitHub API): pollinations/pollinations suppresses issue-side `CrossReferencedEvent`s entirely (0 across #16856's 235-event timeline despite 11 merged PRs whose bodies say `Fixes #16856`; 0 on every fresh closed-issue sample) — so the **only immutable per-PR signal on this repo is `ClosedEvent.closer`**, which exists exactly when the reference was live at merge. Also recorded for future rounds (binding): the REST issues-events endpoint returns **no `edited` events for PR bodies** (post-merge body-edit history is not observable via API), and `closedByPullRequestsReferences` on the issue side is parse-based/mutable just like the PR side.

## Safe repro (offline, RED on pristine `f211b184ad`)

Two new tests in `enter.pollinations.ai/test/quests.test.ts` (repo's own Miniflare + GitHub-mock harness), both **failing on pristine HEAD** and green with the fix:

1. *Live path:* two merged PRs that closed nothing + body-edit-injected closing references (mock state mutated the way GitHub's re-parse would) + two genuine closes as controls → on pristine HEAD the injected PR pays `github:issue:9750 @25` (the bounty); with the fix it pays only `github:merged_pr:9901 @5` (the default every merged PR earns anyway), while the genuine closes still collect `github:issue:9750 @25` and the per-PR `github:merged_pr:9904 @10`.
2. *Historical path:* a closed quest's `closedByPullRequestsReferences` containing the author's pre-cutoff PR (reference edited in post-merge), no close event → on pristine HEAD `github:issue:9760 @25` pays; with the fix nothing quest-related records.

## Fix

Quest payouts now require the quest issue to have a **close event whose closer is the paying PR**:

- `QUEST_ISSUES_QUERY` additionally fetches `timelineItems(first:100, itemTypes:[CLOSED_EVENT])` with the closing PR numbers; `DerivedQuestIssue` carries them as `closedByPrs: number[]` (JSON-serializable for the 5-minute KV cache; entries missing the field — stale cache — fail closed).
- Live path: the bounty quest is selected only from quests the PR's merge **actually closed** (`.filter((candidate) => candidate.closedByPrs?.includes(pr.number))`); otherwise the PR earns the default merged-PR reward.
- Historical path: `historicalPrs` is gated on the same actual-closers set.

**Deliberate trade-off (fail-closed):** quests whose maintainers merge winners while the quest issue is *closed* now pay those PRs the default instead of the bounty — this enforces the quest template's own documented choreography ("We reopen the issue after each merge until we close the quest"). Regression surface measured on the live repo today: 20 QUEST issues total; 4 reward-10 quests with 9 such PRs (5-pollen delta each); every other affected PR was on a reward-5 quest (no dollar delta). Affected winners can be topped up via a manual grant. An attacker-side residual remains only for references added to the body *before* merge and removed before review (the pre-merge `willCloseTarget: true` cross-ref event persists) — that case still requires a maintainer merge of the author's PR and is bounded by per-PR once-only payout.

## Tests

- New: the two injection tests above (RED on pristine → GREEN with fix).
- Updated fixtures: existing quest tests now seed the close events their scenarios always implied (`seedQuestIssue` derives `closedByPrs` from `completedByPrNumber`; four fixture tests push their intended real closes). `quests.test.ts` **63/63**; `tsc --noEmit` 202 pre-existing baseline errors unchanged (none in touched files); biome clean on all three touched files.

## Residuals / notes for maintainers

- The KV cache (`quests:github-issues:v3`, 5-minute TTL) means a just-landed close event may lag up to 5 minutes behind a check — a winner checking within 5 minutes of their merge still pays the default on the first attempt and the bounty on a later check (unchanged behavior for pre-existing reward-label lag).
- `timelineItems(first:100)` per quest issue: the largest quest today has 39 close events; if a quest ever exceeds 100, older close events paginate off — same bound as the existing `closedByPullRequestsReferences(first:100)` read.
- The GitHub-behavior evidence (re-parse, no-close-event, event suppression on this repo) is preserved in this session's scratch notes and is load-bearing for any future quest-integrity work.

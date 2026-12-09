# Issue 178 — repo-mcp's new `grep` tool (upstream PR #21694) refuses nested quantifiers but not overlapping alternations: `(\w|\w\w)+` bypasses the ReDoS guard and stalls the shared worker isolate — a free, unlimited tool call

- **Severity:** Medium-High (shared-isolate availability: one free tool call pins the `pollinations-repo-mcp` worker's thread for its whole CPU budget; repeatable at edge-limiter frequency with no per-account gate)
- **Affected (upstream PR [#21694](https://github.com/pollinations/pollinations/pull/21694) "feat: restore the old Polli's features on the hosted agent", head `8b941cd22`, open as of 2026-12-10):**
  - `apps/mcp/repo/worker.js:29` — the guard `REDOS = /\([^)]*[+*{][^)]*\)[+*{]|\\[1-9]/` refuses only a quantified group that *itself holds a quantifier*, or a backreference;
  - `apps/mcp/repo/worker.js:347-399` — `grep` compiles the caller's pattern with `new RegExp(source)`, then runs `regex.test(line.slice(0, MAX_LINE_SCAN_CHARS))` **synchronously** over up to 2000-char line slices of up to `MAX_GREP_FILES = 200` tracked files fetched from raw.githubusercontent;
  - `shared/registry/mcp.ts:433` — `toolCallCosts: { search_code: REPO_SEARCH_COST, read_file: 0 }`: `grep` is **free**; `gen.pollinations.ai/src/routes/mcp.ts:332` — the per-account limiter covers only `search_code`.
- **Fix branch:** `solution172-repo-grep-redos-alternation` (`0477432b7`, off the `pr21694-base` mirror = the PR head; branch prefix predates the renumber) — fork PR [#197](https://github.com/NamanSoni78/pollinationsai/pull/197) (base `pr21694-base`, the #188/#189/#191 mirror-base convention). Upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope (standing since round 5).
- **Dedup:** exact-id grep across all 177 filed issues — no prior issue covers the `grep` tool (new in this PR) or any user-regex compilation surface. The complexity families already filed are different mechanisms: issue 150/152/155 (news/research worker quadratic *markup* string scanning), issue 133 (zod validation amplification), issue 160 (JSON body parse buffering), issue 146 (Puppeteer evaluate deadline — a *browser* worker, not a JS regex). Round-84's subagent 80-A audited this same PR (bot core, workflows, scrape auth, github lexer — 0 gate-passing) and did not enumerate the grep guard; rounds 85-87 swept the eight *main-side* MCP servers, not this PR's new workers.

## Root cause

Overlapping alternation branches — `(\w|\w\w)`, `(a|ab)` — backtrack **exponentially with no nested quantifier at all**: each additional character doubles the split possibilities, so the guard's `[^)]*[+*{][^)]*\)[+*{]` shape (a group containing a quantifier, itself quantified) never matches. Measured on Node 24 (the workerd engine family):

| word-run length | `(\w|\w\w)+!zz` test time |
|---|---|
| 40 chars | 1.5 s |
| 43 chars | 6.4 s (doubling every ~3 chars) |
| 60 chars | never settles (killed at 5 s) |

Tracked repository files already contain 50-52-character identifier runs (`idx_stripe_card_fingerprint…`, `ChatCompletionRequest…` — verified by scan), so no content planting is required. One synchronous `test()` blocks the isolate's thread — timers cannot even fire — until workerd's CPU limit (≈30 s) kills the request; the tool is free and unthrottled per account, so the stall is repeatable at the edge rate limit (600 req/10 s), crowding out every co-hosted repo-mcp caller per colo. The fetch fan-out ahead of the regex (up to 200 files, ≤1 MiB each) adds ≤17 MiB of egress per call on top.

## Safe repro (deterministic offline; live probes $0)

1. **Guard bypass (unit-level):** on the PR head, `REDOS.test("(\\w|\\w\\w)+zzzz")` → `false` (the pattern is accepted) while `REDOS.test("(a+)+")` → `true`.
2. **Hang (standalone, bounded):** `timeout 5 node -e 'new RegExp("(\\w|\\w\\w)+!zz").test("x".repeat(60))'` → killed at 5 s without settling; growth curve above measured at 22-43 chars.
3. **Suite RED→GREEN:** new case in `apps/mcp/repo/worker.test.js` — on the pristine PR head the three bypass patterns (`(\w|\w\w)+!zz`, `(a|ab)+c`, `(x(?:y|yz))+z`) are accepted instead of refused (**RED**: `expected false to be true`); with the fix all three are refused with the guard's error, while unquantified alternations (`(needle|pin)` still matches), `literal: true`, character-class pipes (`[n|]eedle`) and the pre-existing `(a+)+$` refusal are unchanged.

## Fix

`hasQuantifiedAlternation(source)`: a ~20-line scanner that refuses a `|` **anywhere inside a quantified group** (any nesting depth — `(x(?:y|yz))+z` propagates the inner alternation to the quantified outer group; character classes are excluded because a pipe there is a literal; escapes handled). Whether alternation branches overlap cannot be decided from a pattern's shape, so quantified alternation is refused exactly the way the existing rule refuses `(a+)+`. Error message extended; `literal` remains the escape hatch.

## Verification

- Repo-mcp suite: **39/39 baseline green on the PR head; +1 new test → 40/40 green with the fix** (RED demonstrated by reverting only the worker change).
- Hang measurements above (offline, no production request, $0 spend).
- The maintainers' own guard intent is documented in the file ("A JS RegExp is not linear-time like ripgrep: refuse…") — the fix extends the same policy to the shape it missed.

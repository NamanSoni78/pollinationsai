# Issue 329 — Calculators MCP `diff_text` allows 2000 × 2000 (4M) DP cells per call: a 16 MB table and a 55–117 ms synchronous loop, twice the fleet's 2M-cell budget

- **Severity:** Medium–High (availability / CPU starvation + memory amplification on the shared `calculators-mcp` Worker isolate; same class as the filed-HIGH issue 232, at ~1/3 its CPU magnitude but with a 400× larger per-call allocation)
- **Affected (`upstream/main` `4378408810`):**
  - `apps/mcp/calculators/tools/diff.js:156-164` — the `diff_text` handler caps each side independently (`z.string().max(200000)` per text, 2000 lines per side post-split at `:159`), but the DP cell product `a.length * b.length` is uncapped: up to `2000 × 2000 = 4,000,000` LCS cells per call.
- **Fix branch:** `solution329-calculators-diff-cell-cap` (`7991ea749d`, off `upstream/main` `4378408810`) — fork PR [#379](https://github.com/NamanSoni78/pollinationsai/pull/379)
- **Dedup (three-way):** (1) issue corpus — the only `diff.js` mention anywhere is issue 232's contrast note ("Unlike `apps/mcp/calculators/tools/diff.js:159` (which caps both sides at 2,000 lines)") — i.e. issue 232 examined the per-side caps, not the cell product; grep of all 371 issue docs + WORKLOG for `diff_text`/`lcsTable`/`editScript` = issue 232 (levenshtein) only. (2) Branch ledger — `git log --all -- apps/mcp/calculators/tools/diff.js` shows only the original import commit `990f1ba746` (#20850); no `solution*` branch has ever touched the file. (3) Upstream PR #22040 (issue 232's fix, still open) changes `levenshtein.js` + `worker.test.js` only — verified via its files API. Issue 94/160 cover calculators' unbounded JSON-RPC body (a different defect on the gen side).

## Root cause

`diff_text` validates each side's length independently (200,000 chars / 2000 lines), then calls `toUnified` → `editScript` → `lcsTable`, which allocates the **full** `(a.length+1) × (b.length+1)` `Uint32Array` — up to `2001 × 2001 = 4,004,001` cells ≈ **16 MB per call** — and fills it with a synchronous double loop whose inner step (`sameLine` + `Math.max`) runs over every cell. The in-code comment (`:24-26`) shows the author was aware of the 4M-cell figure and accepted it — but that predates the fleet-wide **2,000,000-cell budget** that issue 232's fix (`MAX_DP_CELLS = 2_000_000` in the sibling `levenshtein.js`, upstream PR #22040) adopted as the calculators directory's standard. levenshtein's rolling-row implementation allocates only ~40 KB for its table; `diff.js`'s full-table implementation makes the same cell count 400× more expensive in memory.

## Impact

Measured offline on the pristine `4378408810` logic at the allowed caps (two 2000-line all-distinct ~100-char texts — inside both the 200,000-char and 2000-line caps):

- **55–60 ms** synchronous CPU per call (5-run mean; 117 ms observed under `node --test` harness on the same machine) — at/above the ~50 ms Workers CPU budget that issue 232 used as its harm threshold (its case: 178 ms for 100M cells, rated High).
- **16 MB `Uint32Array` per in-flight call**; eight concurrent in-flight `diff_text` calls hold 8 × 16 MB = **128 MB of tables — the isolate limit** (concurrent requests on the shared `calculators-mcp` worker interleave while each holds its table until `editScript` returns).

Any authenticated key can reach the tool (`POST gen.pollinations.ai/mcp/calculators` — the same reachability issue 232 used); the pair is repeatable and parallelizable to stall or kill concurrent requests on the shared isolate. Counterpoint recorded honestly: the per-side caps were a deliberate design (the code comment says so), and the CPU magnitude is ~1/3 of issue 232's levenshtein case — the filing rests on (a) the 2× violation of the cell budget issue 232's own fix adopted for this directory, (b) the 400× memory amplifier of the full-table implementation, and (c) the measured overage of the same 50 ms budget line.

## Safe verification (deterministic offline; live probes $0)

- **RED (pristine `4378408810`):** new test `diff_text rejects line-pair products past the DP cell cap` fails — the 2000 × 2000 all-distinct pair **computes in ~117 ms and returns a diff** instead of erroring (the guard does not exist).
- **GREEN (`7991ea749d`):** the same call returns a tool error matching `/cell limit/i`; the asymmetric within-budget control (2000 × 1000 = exactly 2,000,000 cells, no common lines) still succeeds with `added + removed = 3000`.
- **Full suite:** `node --test worker.test.js` **78/78 passing** (77 baseline + 1 new; baseline re-verified 77/77 on pristine main before the change). Baseline suite duration 2.6 s, fixed 2.1 s.
- **CPU/memory measurement harness:** `scripts/r137-diff-measure.mjs` (local session artifact) — 5 runs at 54.2–59.5 ms, table = 4,004,001 cells = 16.0 MB.

## Fix

Mirror the levenshtein guard exactly (same constant, same error-message shape) in the `diff_text` handler, placed after the existing 2000-line check and before `toUnified`:

```js
const MAX_DIFF_CELLS = 2_000_000;
if (a.length * b.length > MAX_DIFF_CELLS) {
    throw new Error(
        `inputs too large for diff_text: ${a.length} x ${b.length} cells exceeds the ${MAX_DIFF_CELLS.toLocaleString("en-US")} cell limit.`,
    );
}
```

Asymmetric inputs inside the budget (e.g. 2000 × 1000, 1414 × 1414) are unaffected; only worst-case square pairs are refused. 9 lines added to `diff.js`, 23 test lines to `worker.test.js` — no other file touched (`git diff --stat`: 2 files, +32).

## Upstream PR

Creation against `pollinations/pollinations` returned `403 Resource not accessible by personal access token` (token is fork-scoped, as in all prior rounds). Fork PR [#379](https://github.com/NamanSoni78/pollinationsai/pull/379) is the review surface; re-aim at upstream when a write-scoped token is available.

# Issue 362 — #22345's comma-separated model list has no count cap: a 4 MiB MCP tool call burns ~4-5 s of synchronous CPU per request in the per-name registry scans on the shared `mcp.pollinations.ai` isolate (free, pre-billing, repeatable)

- **Severity:** High (authenticated-but-free deterministic CPU-exhaustion on the shared isolate serving every MCP caller — the flagship hosted MCP server; measured ~4,085 ms per request vs 121 ms for the same input before the feature landed, a ~40× amplification introduced by the window commit)
- **Affected:** upstream `main` @ `f211b184ad` — `packages/mcp/src/utils/models.js:43-54` (`validateAgainstRegistry` splits the `model` string on commas with no count/length cap, then two O(n×m) `filter` passes over the fetched registry, plus a second upstream `/text/models` fetch per call when any name is unknown to the keyed list); entry schemas without a string cap: `packages/mcp/src/services/textService.js:296` (`model: z.string().optional()`), and the same shape in `imageService.js`, `embeddingService.js`, `model3dService.js`, `audioService.js`; entry paths capped at `MCP_MAX_BODY_BYTES = 4 MiB` (`shared/mcp-request.ts`) on both gateways (`apps/mcp/pollinations/worker.js:74` after Bearer auth, and `gen.pollinations.ai/src/routes/mcp.ts:284` behind `requireUser` + `limitMcpBody`) — so the whole 4 MiB `model` string is reachable at validation.
- **Fix branch:** `solution362-mcp-comma-model-list-cap` (`c74c49d349`, off upstream/main `f211b184ad`) — fork PR [#424](https://github.com/NamanSoni78/pollinationsai/pull/424) (merged; the branch also carries the fork/main union merge, whose `fetchWithAuth`/`readBoundedText` registry-fetch hardening composes cleanly with the cap).

## Root cause

Upstream #22345 added comma-separated model fallback lists: `validateAgainstRegistry` now does

```js
const names = modelName.includes(",")
    ? modelName.split(",").map((name) => name.trim()).filter(Boolean)
    : [modelName];
let unknown = names.filter((name) => !find(models, name));            // O(n×m) pass 1
const publicModels = unknown.length && context ? await fetcher() : []; // second upstream fetch
unknown = unknown.filter((name) => !find(publicModels, name));        // O(n×m) pass 2
```

with `find` a linear scan (`m.name === name || m.aliases?.includes(name)`) over the registry (~160 text models + aliases), **no cap on `names.length`**, and the zod `model` field carrying no `.max()`. A 4 MiB JSON-RPC body (allowed by both gateways' caps) whose `model` field is `"a,a,a,..."` yields ~2.1M names → ~336M scan iterations per filter pass, twice, plus the extra registry fetch — all synchronous CPU on the shared Worker isolate. The tool call is then rejected by the validator, and validation precedes billing, so the burn is **free** and repeatable at the IP-limiter rate; a handful of accounts starves every concurrent caller of `mcp.pollinations.ai` (and the gen `/mcp/pollinations` gateway leg).

## Attack (probe-verified offline against the real module at HEAD)

Harness importing the real `packages/mcp/src/utils/models.js`, `fetch` stubbed with a realistic 200-model registry (the real `/text/models` scale is ~157 entries):

- `validateTextModel("model-3")` → **0.3 ms**, 1 fetch (control).
- `validateTextModel("a,".repeat(2,097,141))` (4 MiB string, the exact size the gateway caps permit) → **4,085 ms**, **2 upstream fetches**, `valid=false`.
- The pre-#22345 code path for the same input: **121.8 ms** — the landed commit amplifies per-request CPU ~40×.
- On the fixed module, the same 4 MiB input returns in **115.1 ms** (the bounded split+trim+filter cost — proportionate to parsing the 4 MiB body itself), 1 fetch, with a clear cap error.

## Fix

Cap the split list at 16 names (a real fallback chain is short — gen tries the names in order) and reject the excess **before** any registry scan or the second fetch:

```js
const MAX_MODEL_LIST = 16;
...
if (names.length > MAX_MODEL_LIST) {
    return {
        valid: false,
        error: `A comma-separated model list may name at most ${MAX_MODEL_LIST} models.`,
    };
}
```

Legitimate lists ≤16 (including a trailing empty name) behave exactly as before.

## Verification (RED → GREEN)

- **RED** (pristine upstream head): the new regression test `a comma-separated model list may name at most 16 models` fails — the 1M-name list validates as `true` after the scans.
- **GREEN** (with fix): 16-name list and trailing-comma case still validate (`valid=true`, model resolved); the 1M-name list returns the cap error before scanning.
- **Suites:** `packages/mcp` full suite **79/79 pass** on the fix branch and on the merged fork tree (which adds the fork's bounded-registry-fetch hardening); biome clean.

## Dedup

Grepped the 404-file ledger (titles + bodies) for comma/model-list/registry-scan priors: nothing covers `packages/mcp/src/utils/models.js` or #22345's split-scan. Closest: **issues 232/329** (calculators DP-cell CPU caps — different file and mechanism), **issue 302** (cohere completion O(n²) suffix re-scan — different file/mechanism), **issues 150/152/178** (regex ReDoS in news/repo-mcp), **issue 243** (coreUtils fetch hygiene — the fork's fetch hardening already addresses that leg here), **issues 85/94/160** (MCP body caps — input-size gates, not this validation-time scan). New call site introduced by the window commit; no prior entry.

## Notes for review

The residual pre-cap cost (~33 ms split + ~88 ms trim/filter at 4 MiB) is bounded by the gateways' existing 4 MiB body caps and is proportionate to the JSON parse of that same body — no further cap needed. A `.max()` on the zod `model` fields was considered and rejected as the fix location: the comma semantics live in the validator, and the string length is already bounded by the body caps; the count is the scan driver.

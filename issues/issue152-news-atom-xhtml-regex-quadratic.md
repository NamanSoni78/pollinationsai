# Issue 152 — news-mcp PR #21602's inline-XHTML escape regex is quadratic on prefixed `<content>` elements: one 512 KiB valid-XML feed pins the shared news worker isolate for 2.5 s through `feed_read` (~15 s through `feed_discover`), silently, from the free tier

- **Severity:** High (availability; cross-tenant CPU DoS of the shared `apps/mcp/news` worker isolate — the issue-150 class, in a **different sink**)
- **Affected (in flight, upstream PR pollinations/pollinations#21602 @ `f5e3884d4`):** `apps/mcp/news/tools/feeds.js:13-17` — `escapeInlineXhtml`, the `/gi` regex `/(<content\b[^>]*\btype\s*=\s*["']xhtml["'][^>]*?(?<!\/)>)([\s\S]*?)(<\/content>)/gi`, applied at `:67` to the full fetched document inside `parseFeed`, which `feed_read` calls directly (`feeds.js:135-137`, no root-element gate) and `feed_discover` calls via `describeFeed` (`discover.js:91-100`) for the page plus each of up to 6 conventional-path candidates. **Not on main** — verified `escapeInlineXhtml` is absent from `origin/main` (`19642bc2c4`) `feeds.js`; the code is new in #21602 ("Adapted from Sugamdeol's #17825").
- **Fix branch:** `solution152-news-atom-xhtml-quadratic` (`490757594`, off `f5e3884d4`, the PR #21602 head; base mirror `pr21602-base`) — fork PR [#170](https://github.com/NamanSoni78/pollinationsai/pull/170)
- **Dedup:** issue 150 / fork PRs #167/#168 cover `discover.js`'s page munging (DOCTYPE/`<?xml`/`<link`/`attributes()` shapes) and PR #21461's `withoutScripts`/`findTags` — its `feeds.js` coverage was explicitly scoped to the XML parser/DTD/entity guards, and `solution150b`'s `feeds.js` contains no `escapeInlineXhtml` (verified). Issues 94/85/114 are MCP *body/memory* caps; issue 133 is zod validation amplification; issue 146 is the Visuals render deadline. No filed issue covers `feeds.js` content escaping — this regex does not exist outside #21602.

## Root cause

The regex's group 1 opens with `<content\b`: the word boundary after `content` matches before **any non-word character**, so prefixed XML element names — `<content-x …>`, `<content:encoded …>` — are start-tag candidates even though their closers (`</content-x>`) can never satisfy the **literal** `</content>` of group 3. The lazy inner `([\s\S]*?)` then scans to end of input looking for a literal close, fails, and the engine **restarts that scan at every start-tag position** — quadratic.

The attack document is **valid XML** (`<feed>` + `<content-x type='xhtml'>a</content-x>` × ~14,170 + `</feed>`, ≤ the 512 KiB `MAX_BYTES` fetch cap), so it passes both of `parseFeed`'s guards (`/<!DOCTYPE|<!ENTITY/i` and `XMLValidator.validate`) before the regex runs. The fetch's 10 s `AbortSignal` only bounds the network leg; the regex runs synchronously after it. Host the flood at any attacker HTTPS origin (the news fetch's URL policy requires a public host — the attacker's own qualifies) and call `feed_read {url}` or `feed_discover {url}`.

The news MCP server is priced **Free** (`requireAccountFunds(c, 0)`), and the call **succeeds** (an empty feed), so nothing alerts — a sustained cadence of one-in-flight call per limiter window pins the isolate's single JS thread and stalls every co-tenant news tool call.

## Impact (measured in this sandbox, node 24, exact regex / real worker code)

| Shape | Unpatched PR head | Fixed branch |
|---|---|---|
| regex alone, 128 KiB flood | 155 ms | < 1 ms |
| regex alone, 256 KiB flood | 632 ms (×4 per ×2 input — quadratic) | < 1 ms |
| regex alone, 512 KiB flood | **2,476 ms** | **0.6 ms** |
| `feed_read` tool path, 512 KiB (RED test) | **2,584 ms** | ~103 ms |
| `feed_discover` (page + 6 candidates on one flood domain) | **~15.4 s per call** | < 1 s |
| control: same size, `<element-x>` instead of `<content-x>` | 115 ms | 115 ms |

No data or money impact — pure cross-tenant availability of the whole news MCP server, for free, silently.

## Safe reproduction (deterministic, offline; $0)

- **RED on the unpatched PR head:** the two new tests in `apps/mcp/news/worker.test.js` fail with `prefixed-content flood took 2583.2ms` and `feed_read flood took ~2594ms` (bound: 1000 ms) — measured through the repo's own harness (`node --test`, mocked `fetch`, MCP client over the worker's `fetch`).
- **Growth curve:** 128→256→512 KiB = 155→632→2,476 ms (×4 time per ×2 input — quadratic).
- **Control:** the same-size document with `<element-x>` elements parses in 115 ms — the pin is the content-regex, not `XMLValidator`/`XMLParser`.

## Fix (fork PR #170)

Replace the regex with **one left-to-right scan with identical matches**: `indexOf`-style walks with two monotonic `lastIndex` regex finders (`/<content/gi`, `/<\/content>/gi`). Every matching decision mirrors the regex exactly — case-insensitive open and close, the `\b` name boundary (skip only when `[A-Za-z0-9_]` continues the name), the open tag spanning to its **first** `>`, the self-closing skip when `/` directly precedes that `>` (in valid XML only the `/>` form), the `type="xhtml"` test (same `\btype\s*=\s*["']xhtml["']` fragment, so a `type=xhtml` inside another attribute's value matches identically), the first-literal-close inner, and verbatim re-emission of open/close. The two performance-critical properties: **a missing close ends the whole search once** (no close ahead of this open means none exists for any later open either), and **each scan starts where the last one stopped** (monotonic `lastIndex`/`indexOf`), so every index is read a constant number of times — worst case O(n) total.

- **Equivalence oracle:** 3,028 cases (legit Atom/RSS feeds, case variants, slash and self-closing edges, prefixed names, mixed open/close forms, unclosed/dangling fragments, type-inside-attribute-value corners, and 3,000 seeded fuzz draws) — **byte-identical output** between the original regex and the linear scan, zero mismatches.
- **Tests:** `node --test worker.test.js` = **42/42 green** on the fix branch (38 pre-existing PR-head tests + 4 new: the two flood bounds, the case/slash equivalence pins). Both flood tests RED on the PR head at 2,584/2,594 ms; the equivalence pins pass on both trees.
- No live probes, **$0 spend** — the pin is not non-destructive to probe live (it stalls the shared isolate); the code path is deterministic and fully covered offline.

## Notes

- Upstream adoption: the head of #21602 lives in the author's fork (`patbing/pollinations:fix/news-feed-inline-xhtml`), so a cross-repo PR cannot target it; fork PR #170's base (`pr21602-base`) is a push-mirror of `f5e3884d4` so its diff shows only the fix. The one-commit fix rebases cleanly onto any future #21602 head, or a maintainer can lift the single commit from PR #170.
- The PR's own feature is good work — the inline-XHTML escaping fixes a real fidelity problem (the PR's tests pass unchanged on the fix branch); this issue is strictly about the complexity class of the scan.

## Update (2026-12-12, round 135 — the quadratic landed on main and was widened; reland delivered)

- **Live on main now.** PR #21602 (`dabc5d5aa3`, 2026-12-12) landed the flagged regex **byte-for-byte without the fix**, and PR #22022 (`f36b00e002`, same day, never adjudicated pre-merge) widened the alternation to `content|summary|title` with an optional namespace prefix and a `\2` backreference close. Measured at HEAD `4378408810` (`apps/mcp/news/tools/feeds.js:15-20`): 512 KiB suffixed-element floods (`<content-x type='xhtml'>` and summary/title variants) pin the isolate JS thread for **1684 / 1625 / 2012 ms** (x4 per doubling; non-matching controls <1 ms); `feed_discover` pays it up to ~7x per call on the free-tier news worker — cross-tenant availability, valid-XML flood on an attacker-controlled HTTPS origin.
- **All three pending fix branches are stale against the landed shape.** `solution152-news-atom-xhtml-quadratic` (`4907575945`), `solution152-news-inline-xhtml-bounded-escape` (`0a574730f5`), and `solution152-news-parsefeed-quadratic` (`58643e9081`) all branch off the pre-widening base `f5e3884d43` and handle `<content` only — merging any of them as-is would leave `summary`/`title` quadratic.
- **Reland delivered:** `reland152-news-xhtml-three-family-linear-scan` (`031100ef66`, fork PR [#330](https://github.com/NamanSoni78/pollinationsai/pull/330), based on current main) — a linear scanner with bit-identical replacement semantics: 7,176-case equivalence oracle (0 divergences; +28,768-case deep fuzz, 0 divergences), 512 KiB floods reduced to ≤11 ms, suite 44/44 → 50/50, `wrangler deploy --dry-run` clean. Recommend superseding the three pending branches with the reland (or rebasing them onto it).

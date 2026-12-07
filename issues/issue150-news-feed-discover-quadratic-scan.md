# Issue 150 — news-mcp `feed_discover` munges attacker-supplied pages with super-linear regex processing: 8 KiB of unclosed `<!DOCTYPE` pins the shared news worker isolate for 7.3 s (cubic); 512 KiB shapes reach 8–40 s; PR #21461 adds 6–40 s shapes of the same family

- **Severity:** High (availability; unauthenticated-signup cross-tenant CPU DoS of the shared `apps/mcp/news` worker isolate)
- **Affected (live, main `54cff93396`):** `apps/mcp/news/tools/discover.js` — `rootElement`'s document-type strip (`/<!DOCTYPE[^][]*(?:\[[\s\S]*?\])?[^>]*>/gi`, catastrophic backtracking), the `<?xml` declaration strip (`/<\?xml[\s\S]*?\?>/g`, quadratic), `declaredFeeds`' tag scan (`/<link\b[^>]*>/gi` matchAll, quadratic), and unbounded tag lengths feeding the `attributes()` regex (quadratic on one giant tag). Live since `b98639aa39` (#21094, 2026-12-02).
- **Affected (in flight, upstream PR #21461 @ `d594f210c1`):** the same file — new `withoutScripts` (three lazy-pair regexes, 6–14 s) and `findTags` (per-match scan, 28–40 s).
- **Fix branches:** `solution150-news-feed-discover-quadratic-scan` (`86c4b7a846`, off `54cff93396`) — fork PR [#167](https://github.com/NamanSoni78/pollinationsai/pull/167); `solution150b-news-quadratic-pr21461` (`1b82895580`, off `d594f210c1`, the PR #21461 head; base mirror `pr21461-base`) — fork PR [#168](https://github.com/NamanSoni78/pollinationsai/pull/168)
- **Dedup:** the news worker's *fetch* policy, DTD/entity guards and XML parser were covered (W48-A, W54-C, session-49's `feeds.js` verdict, issue 21's audio-fetch class in a different app); no prior issue covers `feed_discover`'s HTML/XML *munging*. Closest filed classes: issues 94/85/114 are MCP *body/memory* caps; issue 133 is zod validation amplification; issue 146 is the Visuals render deadline. None cover this tool's page processing.

## Root cause

`feed_discover` fetches up to 512 KiB of an attacker-chosen public HTTPS page (`getText(url, undefined, true)`, `fetch.js` `MAX_BYTES`) and then munges it **synchronously** in the shared news worker isolate:

1. `describeFeed(page.text)` → `rootElement(page.text)` — strips the XML declaration and document type with two super-linear regexes. The DOCTYPE strip backtracks catastrophically on unclosed declarations: growth is cubic (measured 8 KiB → 7.3 s; 16 KiB → 58 s; 32 KiB → >90 s). The `<?xml` strip is quadratic (512 KiB → 8.7 s).
2. `declaredFeeds(page.text)` — scans `<link` tags with `/<link\b[^>]*>/gi` matchAll: each unclosed marker rescans to end-of-input (512 KiB → 10.1 s), and when a `>` exists far away one giant "tag" of up to 512 KiB is pushed and fed to the `attributes()` regex, which is quadratic on it (~2.3 min extrapolated).
3. PR #21461 adds `withoutScripts` (three `[\s\S]*?<\/tag` lazy-pair regexes — 6–14 s on unclosed-marker pages) and a quote-aware `findTags` whose inner scan runs to end-of-input per match (28–40 s).

The tool is reachable by any key with a non-negative balance — the news server is priced **Free** (`shared/registry/mcp.ts`), `requireAccountFunds(c, 0)` — and `tools/list` skips even that. One request pins the isolate's single JS thread for the whole duration; every concurrent co-tenant news tool call stalls; the request itself succeeds, so nothing alerts. The gen edge limiter's 10 s windows still allow a sustained cadence of one-in-flight pinned call per window per key.

## Impact

One 8 KiB attacker page (`<!DOCTYPE` × 910) pins the shared news isolate for ~7.3 s per call; larger floods (up to the 512 KiB cap) pin it for 10–40 s (main) or 6–40 s (with #21461 merged), cross-tenant, for as long as the attacker keeps calling. No data or money impact — pure availability of the whole news MCP server.

## Safe reproduction (deterministic, offline; $0)

All timings measured in this sandbox with node 24 / the repo's own harnesses (no network calls to the victim service; the attacker page is simulated with the mocked fetch the test files already use):

- **Live-main leg (RED for PR #167):** `apps/mcp/news/worker.test.js` new test "feed_discover stays fast on a page that never closes its markers" — on unpatched `54cff93396` it fails with **`the doctype flood took 7304ms`** (bound: 1000 ms). The other three shapes measured standalone: `<?xml` flood 8.7 s, `<link` flood 10.1 s, giant-tag ~2.3 min (extrapolated from the measured 32 KiB → 535 ms curve).
- **PR #21461 leg (RED for PR #168):** the same harness shape on the unpatched PR head, measured through the real tool path: `<script>` flood **6.1 s**, `<script` flood **14.1 s**, `<link` flood **28.0 s**, `<link a="` flood **27.1 s**.
- **Growth curves (standalone):** DOCTYPE strip: 8→16 KiB doubles input, ×8 time (cubic); `attributes()` on one tag: 8/16/32 KiB → 34/134/535 ms (quadratic).

## Fix

**PR #167 (main):** scan, don't backtrack — the style the file already uses for comments:

- `rootElement` skips the prolog by `indexOf`: BOM, whitespace, comments, `<?xml … ?>` (first `?>`), `<!DOCTYPE …>` (first `>`, subset included — that is where the old regex stops too). Unterminated items → `null`, after one linear scan.
- `findTags(html, name)` replaces the `/<name\b[^>]*>/gi` matchAll: short-marker `matchAll` + `indexOf(">")` per tag; a match inside the previous tag belongs to it (the old `[^>]*` semantics, oracle-pinned); **no `>` anywhere ahead → break** (exact kill for unclosed-marker floods); floods cut at `MAX_TAG_LENGTH = 2048` and `MAX_TAGS = 200` (a real `<link>` tag fits — the tool already bounds the URL argument at 2048).
- One documented divergence, a correctness fix: an empty `<!DOCTYPE>` (no name, immediately followed by `>` and more markup) no longer swallows the root element the old regex consumed — the walker treats the first `>` as the declaration's end. Pinned explicitly.

**PR #168 (PR #21461 head):** `withoutScripts` → linear `withoutTagPairs` per tag (exact semantics of the three lazy-pair regexes, oracle-pinned with a 400-draw fuzz); `findTags` keeps its quote-aware scan + gains the no-`>` break and the same two flood bounds.

Both: full news suites green (**40/40** on main, **44/44** on the PR head — the PR's own tests included), `biome check` clean, zero live-probe spend.

## Notes

- Production reachability of the news server was confirmed live in round 61 (concurrent entry) probe matrix: `GET /mcp` lists `news` priced "Free", and `/mcp/news` answered the key-authenticated probes. The bug itself was **not** probed live: a stalled page would pin the shared isolate (not non-destructive), so verification is offline-only, which is deterministic for this code path (the regexes and inputs are exact).
- The old DOCTYPE regex's `[^][]` class parses as *one any-character plus a run of `]`*, not "not `]` and not `[`" — the legacy source is replicated verbatim in the oracle test for that reason.

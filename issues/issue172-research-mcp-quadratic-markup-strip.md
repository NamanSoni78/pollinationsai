# Issue 172 — research-mcp strips depositor-controlled markup quadratically: one hostile abstract burns 11.6 s of shared-worker CPU (256 KiB; ~47–67 s at the 512 KiB fetch cap)

- **Severity:** High (availability — per-request CPU burn on the shared research-mcp worker, publisher/depositor-triggerable; the same class upstream itself just fixed in news-mcp #21674)
- **Affected:** `apps/mcp/research/tools/crossref.js:10` (`cleanString`: `String(val).replace(/<[^>]+>/g, " ")` on the full abstract) and `apps/mcp/research/tools/datacite.js:20` (`cleanText`: same pattern on descriptions/publisher/subjects) — upstream `pollinations/pollinations` main @ `0d171a842b` (2026-12-09). Reached through the real MCP tool paths `crossref_work` / `crossref_search` and `datacite_doi` / `datacite_search`.
- **Fix branch:** `solution172-research-mcp-quadratic-markup-strip` — fork PR [#194](https://github.com/NamanSoni78/pollinationsai/pull/194)
- **Dedup:** zero prior-file overlap — `rg -li crossref|datacite` over `issues/` returns nothing. Issue 85 (mcp-worker-request-body-caps) is the request-side body cap; issues 22/77/93/107 are the gen community-endpoint response caps (a different worker and a different primitive); upstream's own #21674 fixed the identical quadratic-parse class in **news-mcp** only — its diff does not touch research-mcp, and the two research sites are byte-identical on main and on the #21674 PR head.

## Root cause

Both cleaners strip markup with the global regex `/<[^>]+>/g` over the **entire** depositor-controlled field **before** the 8,000-character cut (`ABSTRACT_LIMIT` / `DESCRIPTION_LIMIT` is applied only after `cleanString`/`cleanText` returns, in `formatWork` / `formatDescription`). A body of unclosed `<` markers has no `>`, so at every `<` the engine scans `<[^>]+>` to end-of-string before failing and advancing one character — O(n²):

- 64 KiB hostile body (`"<a".repeat(32000)`): **736 ms** (main-agent measured)
- 256 KiB (`"<a".repeat(128000)`): **11,630 ms**
- 512 KiB (the package's own fetch cap, `shared/response-bytes.ts` 512 KiB limit): subagent-measured **67,348 ms** (and 64,000→2,954 ms shows the 4×→~15× quadratic scaling)

The attacker is third-party and cheap: any Crossref publisher deposit controls `abstract` (JATS text), any Zenodo/DataCite depositor controls `descriptions` — depositing `"<a".repeat(256000)` is a one-time, free metadata edit. Every user query of that DOI (`crossref_work {doi}` / `datacite_doi {doi}`) then burns tens of seconds of CPU on the **shared research-mcp worker** — CPU-quota starvation and request latency for every co-tenant request; at the 512 KiB cap one call burns up to ~67 s, either exhausting the worker's CPU budget or pinning the isolate. The hostile body also passes every upstream control on the way in: https/public-zone URL policy, the 512 KiB bounded read, and the 10 s wall-clock fetch deadline (the burn happens after the fetch resolves, in the strip).

## Safe reproduction (non-destructive, isolated)

New regression test in `apps/mcp/research/worker.test.js` — hostile 256 KiB abstract/description served through the real MCP tool dispatch (`mock.method(globalThis, "fetch", ...)`, the package's own harness shape), asserting the tool call completes under 2 s. **RED on unpatched main: `AssertionError: crossref strip took 11630 ms`** (crossref + datacite legs together burn 23.8 s of CPU inside one test). Deterministic, offline, $0.

## Fix

Replace both regex strips with a single-pass `stripMarkupTags` (new `apps/mcp/research/tools/markup.js`): one left-to-right `indexOf` scan — each well-formed `<...>` tag becomes exactly one space (the old replace semantics), an unclosed `<` ends the scan with the remainder kept as literal text (old semantics — the old regex also left unclosed markers in the output), and `<>` stays literal (the old `<[^>]+>` needed 1+ inner chars and never matched it). Linear O(n): the 256 KiB hostile body strips in single-digit milliseconds. `crossref.js cleanString` becomes `decodeEntities(stripMarkupTags(val))…`; `datacite.js cleanText` becomes `stripMarkupTags(val)…` — whitespace normalization, entity decode and the 8,000-char cut are unchanged.

## Verification (repo's own harness, `node --test`)

- **RED** on unpatched main: the new test fails with `crossref strip took 11630 ms` (measured 23,813 ms wall for the two legs)
- **GREEN** with the fix: hostile test 345 ms total; full package suite **41/41** (`worker.test.js` + `source.test.js`); `npx wrangler deploy --dry-run` clean
- First-hand main-agent timing (node one-liner): old strip 256 KiB = 11,632 ms / 64 KiB = 736 ms — the quadratic shape; subagent-measured 512 KiB = 67,348 ms at the fetch cap

Live probes: **$0** (deterministic offline; the bounty key was not used).

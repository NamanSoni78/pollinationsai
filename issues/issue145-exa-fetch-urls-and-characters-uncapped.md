# Issue 145 — `web_fetch_exa` still accepts unbounded `urls` and `maxCharacters` (the `numResults` cap was never completed for the fetch tool)

- **Severity:** Medium-High (per-page platform-cost amplification on the platform `EXA_API_KEY` plus response buffering in the worker isolate — the exact class live-verified on 2026-11-17 by fork issue 7)
- **Affected:** `apps/exa-mcp/worker.js:172-176` (`web_fetch_exa` input schema) — upstream `pollinations/pollinations` main @ `0a1312165` (2026-11-29)
- **Fix branch:** `solution145-exa-fetch-caps` (`d7a04e4`, off `0a1312165`) — fork PR [#163](https://github.com/NamanSoni78/pollinationsai/pull/163)
- **Dedup:** fork issue 7 filed this exact tool (live PoC: 25 URLs × 100k chars accepted, 0.025 pollen billed) and a fork fix branch exists — but the cap never landed upstream, and `issues_mds` (the canonical registry) has no entry for it. Filed here so the upstream gap is tracked at the current HEAD.

## Root cause

`web_search_exa` capped `numResults` at 10 with a mirrored test assertion (`worker.test.js:81`), but its sibling kept both knobs unbounded:

```js
inputSchema: z.object({
    urls: z.array(z.url()).min(1),                          // no max
    maxCharacters: z.number().int().positive().optional(), // no max
}),
```

Both are billed per page onto the platform key — `runWithUsage(..., "exa.contents.text.v1", params.urls.length, ...)` reports the caller-chosen URL count as the receipt units, and Gen's new fixed-rate settlement (`costFromReceipt` for exa) bills that cost directly. The response is also buffered whole before the usage headers attach, so the isolate memory is the only bound besides the bill.

## Impact

A key with 0.01 pollen can extract dollars of Exa spend per call: `urls.length` and `maxCharacters` are both attacker-chosen, each URL is a per-page charge, and the concatenated text of every page is buffered. Live-verified bound on 2026-11-17: 25 URLs × 100k characters accepted and billed (0.025 pollen); nothing rejects anything larger.

## Safe reproduction (deterministic offline; $0 live)

`apps/exa-mcp/worker.test.js` — schema assertions added to the existing tool-listing test:

```js
assert.equal(tools[1].inputSchema.properties.urls.maxItems, 10);
assert.equal(tools[1].inputSchema.properties.maxCharacters.maximum, 50_000);
```

- **Unpatched `0a1312165`:** `AssertionError` — `maxItems` is undefined.
- **Fixed:** both assertions hold.

## Fix (`solution145-exa-fetch-caps`)

```js
const MAX_FETCH_URLS = 10;
const MAX_FETCH_CHARACTERS = 50_000;

urls: z.array(z.url()).min(1).max(MAX_FETCH_URLS),
maxCharacters: z.number().int().positive().max(MAX_FETCH_CHARACTERS).optional(),
```

The exact pattern the search tool already uses for `numResults`.

## Verification

- RED on unpatched main: **1 failed** assertion. GREEN with the fix: `worker.test.js` **4/4**.
- Live probes: **$0** (the 2026-11-17 live PoC in fork issue 7 already established the unpatched behaviour).

# Issue 143 — `COMPOSIO_MULTI_EXECUTE_TOOL` bills unbounded `tools.length` units, and the Connectors server has no body limit

- **Severity:** Medium-High (one-request platform-cost amplification: a caller-chosen action count executes on the platform Composio key and is billed 1:1 as receipt units; the JSON body is itself unbounded)
- **Affected:** `apps/composio-mcp/worker.js:226-250` (`routerUsage` units), `gen.pollinations.ai/src/routes/mcp.ts:198-204` (`composio` absent from `bodyLimitedMcpServers`) — upstream `pollinations/pollinations` main @ `0a1312165` (2026-11-29), i.e. 4 commits after the fixed-rate MCP billing landed
- **Fix branch:** `solution143-composio-multi-execute-caps` (`6f68dab`, off `0a1312165`) — fork PR [#161](https://github.com/NamanSoni78/pollinationsai/pull/161)
- **Dedup:** fork issues 7/17 filed this class (exa fetch caps; composio multi-execute unbounded) and their fix branches exist on the fork — but at this upstream HEAD neither cap is present and the new `usageCost`/`settleUsage` receipt path makes the units the actual bill, so the residual is re-filed here as an upstream issue with the new billing context. Not covered by any issue 1-142 in `issues_mds`.

## Root cause

Commit `0f643fa` (fixed-rate MCP billing) made Gen bill `adjustmentUnits` straight from the worker receipt:

```ts
const cost = usageCost(server, usage);      // rate.unitCost * usage.adjustmentUnits
const price = cost * server.priceMultiplier;
```

The Connectors worker reports the caller-controlled `tools.length` as those units, with no ceiling:

```js
const tools = payload.params.arguments?.tools;
const units = billable
    ? Array.isArray(tools)
        ? Math.max(1, tools.length)          // unbounded
        : 1
    : 0;
```

and `composio` is absent from `bodyLimitedMcpServers`, so the JSON body carrying that array is unbounded too (`ask-jev`, `computer`, `exa`, `ffmpeg`, `pollinations` are capped at 4 MiB).

## Impact

One `tools/call` with `tools: [...]` of length N:

- executes N real actions on the platform's Composio key (~$0.002 per action at Pro rates — the registry's own 30-day cost estimate), a one-request cash amplification any free Quest-balance account can repeat;
- bills N × 0.0002 pollen as receipt units (overdraft into negative balance per the known clamp class — the audit harness measured `tierBalance` reaching **−1** from a $1 wallet with 10,000 tools);
- buffers an unbounded JSON body in the Connectors worker isolate.

## Safe reproduction (deterministic offline; $0 live)

`apps/composio-mcp/worker.test.js` — new test `caps the multi-execute bill at 25 actions` (5,000-entry `tools[]`):

- **Unpatched `0a1312165`:** `adjustmentUnits` header = **"5000"**, `cost` = 1.0 — the test fails.
- **Fixed:** `adjustmentUnits` = **"25"**, `cost` = 0.005.

Gen-side: with `"composio"` added to the body-limited set, an oversized Connectors body now returns 413 before the JSON parse (pinned by the existing oversize test pattern in `mcp-proxy.test.ts`).

## Fix (`solution143-composio-multi-execute-caps`)

```js
const MAX_MULTI_EXECUTE_TOOLS = 25;
const units = billable
    ? Array.isArray(tools)
        ? Math.min(Math.max(1, tools.length), MAX_MULTI_EXECUTE_TOOLS)
        : 1
    : 0;
```

Actions past the cap may still run upstream, but neither the platform cost nor the caller bill grows past it — the billable ceiling is what the fix controls. Plus `composio` joins the 4 MiB bodyLimit set.

## Verification

- RED on unpatched main: **1 failed** (5000-unit receipt). GREEN with the fix: `worker.test.js` **9/9**; gen `mcp-proxy.test.ts` **44/44**; gen `tsc` clean.
- Live probes: **$0**.

## Notes for reviewers

- 25 matches Composio's own UI batch sizes and the fork's earlier `solution17` proposal; a lower cap is fine — the point is that a ceiling exists.
- The real long-term fix is a preflight quote for receipt-billed tools (`requireAccountFunds(price)` with a maximum-cost estimate); the registry already carries per-tool `toolCallCosts` for the fixed-rate servers.

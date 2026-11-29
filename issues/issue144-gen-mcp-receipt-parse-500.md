# Issue 144 — A malformed MCP usage receipt 500s the request *after* the tool ran, discarding the caller's answer and skipping settlement

- **Severity:** Medium (server-fault handling: a receipt anomaly from any receipt-billing MCP worker turns a successful tool call into a 500 with the result discarded and the settlement dropped — money lost, plus a caller-visible outage for a fault that is not theirs)
- **Affected:** `gen.pollinations.ai/src/routes/mcp.ts:300` (`parseMcpUsageHeaders` called outside the settlement guard) — upstream `pollinations/pollinations` main @ `0a1312165` (2026-11-29)
- **Fix branch:** `solution144-gen-mcp-receipt-500` (`7761141`, off `0a1312165`) — fork PR [#162](https://github.com/NamanSoni78/pollinationsai/pull/162)
- **Dedup:** no filed issue covers receipt-parse failure handling; issues 72/95-class findings are settlement *drops* on provider failures, not the unhandled parse throw. `git grep -l "parseMcpUsageHeaders" issues/` returns nothing.

## Root cause

The MCP proxy wraps every fallible step after the tool ran in a logged, non-surfacing guard — except the receipt parse:

```ts
if (server.billing === "usage_receipt") {
    const usage = parseMcpUsageHeaders(response.headers);   // ← unguarded throw
    if (usage) {
        try {
            await settleUsage(c, server, usage, startedAt);
        } catch (error) {
            c.var.log.error("MCP billing failed: {error}", { ... });
        }
    }
}
```

`parseMcpUsageHeaders` (`shared/mcp-usage.ts:19-44`) throws on a malformed receipt: non-finite or negative `cost`, `status` outside 100-599, missing `tool`/`adjustmentId`, non-integer status. All four receipts are currently well-formed, so the throw is the failure mode of the next worker bug — but the receipt headers are a trust boundary read after the fact, and the route's own convention (see the `settleUsage` guard) is that a server-side fault never discards the caller's answer.

## Impact

A receipt anomaly from `composio`/`computer`/`exa`/`ffmpeg` (or any future receipt-billing worker):

1. the unhandled throw reaches Gen's error funnel → caller gets **500**, never the JSON-RPC body the tool produced;
2. `settleUsage` never runs → the call goes unbilled (platform cost absorbed);
3. the affected server *looks* broken to every caller even though the tool executed correctly.

## Safe reproduction (deterministic offline; $0 live)

`gen.pollinations.ai/test/mcp-proxy.test.ts` — new test `returns a successful answer and charges nothing when a receipt is malformed`; the Exa binding stub in `vitest.config.ts` gains a `broken` tool that emits `x-pollinations-mcp-cost: "not-a-number"`:

- **Unpatched `0a1312165`:** the request **500s** and the tool's answer is lost (test fails).
- **Fixed:** **200** with the tool's answer; balance untouched (`tierBalance: 1`).

## Fix (`solution144-gen-mcp-receipt-500`)

Move the parse inside the same guarded, logged pattern:

```ts
let usage: McpUsageReceipt | undefined;
try {
    usage = parseMcpUsageHeaders(response.headers);
} catch (error) {
    c.var.log.error("MCP receipt was invalid: {error}", { ... });
}
if (usage) { /* settle as before */ }
```

## Verification

- RED on unpatched main: **1 failed** (500, answer lost). GREEN with the fix: `mcp-proxy.test.ts` **45/45**; gen `tsc` clean.
- Live probes: **$0**.

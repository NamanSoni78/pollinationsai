# Issue 330 — Credentialed Redirect Following, Missing Origin Pinning, and Unbounded MCP Timeouts in Prompt Agents

- **Severity:** High (Bearer token / internal auth forwarding across 3xx redirects, origin drift, and indefinite Worker subrequest hangs)
- **Affected:** `gen.pollinations.ai/src/text/agents/client.ts`, `gen.pollinations.ai/src/text/agents/runtime.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution330-prompt-agent-mcp-redirect-origin-and-timeouts` (`a07c429`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/380

## Root Cause

1. `gen.pollinations.ai/src/text/agents/client.ts` forwarded credentialed agent requests without pinning the target origin, without `redirect: "manual"` + 3xx refusal, and without a per-request timeout.
2. `loadMcpTools()` in `gen.pollinations.ai/src/text/agents/runtime.ts` explicitly passed `redirect: "follow"` on credentialed MCP transport fetches, had no timeout on transport calls or `client.tools()` discovery, and waited on `close()` without bounding hung connections.

## Safe Offline Verification (`$0` live spend)

- Transpiled `runtime.ts` with `esbuild` and ran isolated offline `node --test` (`3/3` pass): verified origin-mismatch rejection, `302` redirect refusal with body cancellation, and bounded timeouts on MCP tool discovery and cleanup.

## Fix

- Added `createScopedAgentFetcher()` in `client.ts` enforcing strict origin pinning, `redirect: "manual"` with 3xx refusal + body cancellation, and a 60s timeout.
- Replaced `redirect: "follow"` in `loadMcpTools()` (`runtime.ts`) with origin-pinned `redirect: "manual"` + 3xx refusal + 30s timeout, bounded `client.tools()` with a 15s timeout, and switched `close()` to `Promise.allSettled` with a 5s timeout.

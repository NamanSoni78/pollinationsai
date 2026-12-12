# Issue 234 — Unbounded recursive self-invocation of delegated `code_agent` / `prompt_agent` runs bypasses per-isolate CPU & subrequest limits

- **Severity:** High (sandbox limit bypass / amplification DoS — a free `$0` private `code_agent` can recursively invoke itself via its `ag_` token to spawn fresh `CODE_AGENTS` Worker isolates with fresh `{ cpuMs: 5_000, subRequests: 64 }` limits indefinitely)
- **Affected (`upstream/main` `55c52b27f`):**
  - `shared/auth/agent-run-token.ts:12-122` (`AgentRunClaims`, `signAgentRunToken`, `verifyAgentRunToken`) — carried no signed call-chain or recursion-depth claim.
  - `gen.pollinations.ai/src/text/communityEndpoint.ts:61-117` (`mintDelegatedToken`) — minted child `ag_` tokens without checking for invocation cycles or maximum delegation depth.
  - `gen.pollinations.ai/src/text/handler.ts:92-102` and `gen.pollinations.ai/src/text/responses/handler.ts:121-127` — passed only `parentRunExpiresAt`, not the parent `agentRun` claims.
- **Fix branch:** `solution218-code-agent-recursion-depth-guard` (`c513bb176`, off `upstream/main` `55c52b27f`) — fork PR [#248](https://github.com/NamanSoni78/pollinationsai/pull/248)
- **Dedup:** Issue 209 covered code-agent outbound SSRF and `/account/*` path scoping; issue 215 covered GitHub source streaming/deadlines. No prior issue covers recursive agent delegation cycles or unbounded call depth on `ag_` tokens.

## Root cause

When a `code_agent` or `prompt_agent` calls back into `gen.pollinations.ai` using its delegated `ag_` token, `mintDelegatedToken` clamped the child token's expiry to `parentRunExpiresAt` but tracked neither the calling agent chain nor the nesting depth. A free (`$0`) private agent could therefore call itself (direct cycle `A -> A`) or mutually recurse (`A -> B -> A`) to mint fresh `ag_` tokens and spawn fresh `CODE_AGENTS` isolates with reset CPU and subrequest budgets.

## Safe verification (deterministic offline; live probes $0)

Added regression test `"delegated agent tokens enforce recursion cycle detection and maximum call depth"` in `gen.pollinations.ai/test/agent-run-token.test.ts`:
- Verifies signed `callChain` propagation across hops (`["agent-a"]` → `["agent-a", "agent-b"]`).
- Verifies direct self-recursion (`agent-a -> agent-a`) and mutual recursion (`agent-a -> agent-b -> agent-a`) are rejected with HTTP 400 (`Recursive agent invocation cycle detected`).
- Verifies legitimate multi-hop delegation succeeds up to `MAX_AGENT_CALL_DEPTH` (`4`), and hop 5 is rejected with HTTP 400 (`Maximum agent call depth (4) exceeded`).
- `vitest run test/agent-run-token.test.ts test/code-agent.test.ts`: **15/15 passing**; `npm run typecheck` (`tsc --noEmit`) clean.

## Fix

1. Add `MAX_AGENT_CALL_DEPTH = 4` and an optional signed `callChain?: string[]` claim to `AgentRunClaims`, `signAgentRunToken`, and `verifyAgentRunToken` in `shared/auth/agent-run-token.ts` (backwards-compatible with in-flight tokens without `callChain`, falling back to `[agentModelId]`).
2. Pass `parentAgentRun: c.var.auth?.agentRun` into `communityEndpointGatewayContext` and `communityEndpointModelConfig` from both `/v1/chat/completions` and `/v1/responses`.
3. In `mintDelegatedToken`, reject any cycle (`ancestors.includes(endpoint.modelId)`) or depth overflow (`ancestors.length >= MAX_AGENT_CALL_DEPTH`) with `HTTPException(400)` before minting a child token or spawning a new isolate.

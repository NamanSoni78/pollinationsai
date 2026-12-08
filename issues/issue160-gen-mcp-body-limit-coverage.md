# Issue 160 — the Gen MCP proxy parses unbounded request bodies for 7 of its 15 servers: an authenticated caller can OOM/reset the shared `gen.pollinations.ai` isolate (the main production API worker) with a single ~50-100 MiB JSON-RPC body

- **Severity:** High (availability — isolate reset kills every concurrent request on the main API worker; the same class as the filed news quadratics, but memory-amplified and cheaper to trigger)
- **Affected (upstream `main` @ `19642bc2c4`):** `gen.pollinations.ai/src/routes/mcp.ts` —
  - `bodyLimitedMcpServers` (`:242-251`) enumerated only 8 ids: ask-jev, composio, computer, exa, ffmpeg, pollinations, pollinations-code, visuals (the issue-86 fix, PR #20776-era, later extended);
  - the cap middleware **skips** any server not in the set (`:270-274`):
    ```ts
    if (!bodyLimitedMcpServers.has(c.req.param("serverId"))) return next();
    ```
  - but the `.all` handler then does `await c.req.raw.clone().json()` **unconditionally for every POST** (`:278-286`) before forwarding to the service binding — this clone-and-parse runs *after* `auth()` and *outside* the 413 gate for the uncovered servers.
  - Static set-diff (run on HEAD) of `shared/registry/mcp.ts` ids vs the set: **uncovered = machines, calculators, network, packages, news, research, repo** (7 of 15). Of those, only `machines` has its own worker-side 4 MiB cap (`apps/mcp/machines/worker.js:407`) — and it fires after Gen has already parsed the body; the other six parse via the SDK with no Gen-side cap at all.
  - History confirming the gap, not a choice: all 7 predate the fix (machines 2026-10-17; news/research/network/packages/calculators 2026-11-04 #18415; repo 2026-11-29) while the fix enumerated only the workers that already had caps; its regression test hardcodes exactly the 8 covered ids (`gen.pollinations.ai/test/mcp-proxy.test.ts:695-730`).
- **No compensating control:** no global body limit on the Gen Hono app; no WAF/body rule; the edge rate limiter (`wrangler.toml:288-305`) allows 600 req/10 s per key — it bounds request *rate*, not per-request memory.
- **Fix branch:** `solution160-gen-mcp-body-limit-coverage` (off `upstream/main` `19642bc2c4`) — fork PR [#182](https://github.com/NamanSoni78/pollinationsai/pull/182) (upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope; re-point on request once a `pull_requests:write` token is provided)
- **Dedup / lineage:** issue 86 filed the *worker-side* JSON-RPC body caps (`solution86-mcp-worker-body-caps`, PR #97) and its Gen-side extension added the per-server set — this finding is the coverage gap of that very fix (the 7 servers the opt-in enumeration missed), not a new mechanism; issue 144 (gen mcp receipt 500) is the billing path on the same route, disjoint; the news quadratic family (150/152/155) is CPU-bound in the *worker*, this is memory-amplified in *Gen itself*; composio's own `request.clone().json()` (`apps/mcp/composio/worker.js:385-388`) is uncapped but composio **is** in the Gen set, so the edge caps it.

## Root cause

The issue-86 fix made the 413 body cap opt-in per server at the Gen proxy, but the pre-forward `clone().json()` (needed for batch-request rejection) is unconditional. For the 7 never-added servers, a body up to Cloudflare's ~100 MB request ceiling is fully buffered by the tee (`clone()`), fully materialized as a string by `.json()`, and parsed — ~2-3× the body size in isolate memory, synchronously, before the 413 could ever fire.

## Impact

Any account with a valid (free) API key sends `POST https://gen.pollinations.ai/mcp/news` (or /repo, /research, /network, /calculators, /packages, /machines) with a 50-100 MiB JSON-RPC body (one message with a huge string argument):

- the clone-teed forward copy plus the parsed string put ≥ ~3× the body in isolate RSS (measured model below); a ≥ ~50 MiB body crosses the 128 MB workerd isolate limit on that amplification alone → isolate reset (error 1102) killing **every concurrent request on the shared Gen isolate** — the main production API worker;
- smaller-but-large bodies still block the isolate thread for the synchronous parse (measured 196 ms for a 96 MiB JSON.parse);
- repeatable well within the 600 req/10 s per-key limit.

## Safe reproduction (deterministic, offline; $0)

1. **Static** (node, run on HEAD): set-diff of `MCP_SERVERS` ids vs `bodyLimitedMcpServers` — 7 of 15 uncovered (listed above).
2. **RED through the repo's own harness** (`test/mcp-proxy.test.ts`'s parameterized 413 test, re-derived from `MCP_SERVERS.map(({id}) => id)` instead of the hardcoded 8): for each of the seven, an oversized streamed body (`MCP_MAX_BODY_BYTES + 1`) returns **500, not 413** — `expected 500 to be 413`, RED on `upstream/main` `19642bc2c4`; the body is parsed/forwarded instead of rejected.
3. **Memory amplification model** (independent `/tmp` benchmark of the clone-teed `c.req.raw.clone().json()` shape): reading the clone while the original awaits forwarding — 32 MiB body → 97 MiB RSS; 64 MiB → 96 MiB; **96 MiB → 288 MiB RSS (~3×)** before the forwarded branch drains.
4. **CPU:** V8 `JSON.parse` of a 96 MiB JSON-RPC body — 196 ms (vs 4 ms at 4 MiB).

Live-probe spend **$0** (fully offline; the harness uses the repo's own vitest-pool-workers `SELF.fetch`, no production request made).

## Fix (fork PR #182)

Derive the set from the registry so a future server cannot be silently left out (`gen.pollinations.ai/src/routes/mcp.ts`):

```ts
const bodyLimitedMcpServers = new Set<string>(MCP_SERVERS.map(({ id }) => id));
```

and the 413 test derives its cases the same way (`test.for(MCP_SERVERS.map(({id}) => id))` — the pattern already used by the adjacent "requires a Pollinations credential" test at `:522`). No MCP tool on any of the 7 servers needs >4 MiB (their zod schemas cap inputs at ≤2048-char URLs / 500-char names). Defense-in-depth note for the workers themselves: the 6 without a worker-side `readMcpRequestBody` should adopt it like `machines` did — tracked here as a follow-up, not part of this minimal patch.

**Verification:** RED→GREEN as above — oversized-stream tests **8/15 → 15/15** (the seven each 500→413); mcp suites **266/266** (`mcp-proxy` + `mcp-card` + `model-registry` + `community-endpoints`); `tsc --noEmit` clean.

## Post-filing addendum (round 73, 2026-12-09): live differential probe confirms the Gen-side gap; one factual correction on the worker-side caps

**Live differential probe (non-destructive, 5 MiB body — deliberately far below the 50-100 MiB kill range; 0 pollen):**

| Endpoint (5 MiB JSON-RPC body) | Result |
|---|---|
| `POST gen.pollinations.ai/mcp/exa` (covered server) | **413 in 0.97 s, platform format** (`{"success":false,"error":{"code":"PAYLOAD_TOO_LARGE"...}}`) — rejected at the proxy, body never parsed |
| `POST gen.pollinations.ai/mcp/news` (uncovered server) | **413 in 0.30 s, JSON-RPC worker format** (`{"jsonrpc":"2.0","error":{"code":-32000,"message":"Payload Too Large: Request body must not exceed 4194304 bytes"}}`) — **the body was forwarded to the worker and rejected downstream**, proving Gen's proxy applied no cap and had already `clone().json()`-parsed the full body itself |

This is the production confirmation of the finding's mechanism: for the uncovered servers, the 413 the caller eventually sees comes from the *worker*, after the shared Gen isolate has already buffered and parsed the whole body — at 5 MiB that is harmless; at 50-100 MiB it is the isolate-reset amplification this issue files. The fix (PR #182) moves the rejection to the proxy for all 15 servers, before any parse.

**Correction to the worker-side note above (and to the round-72 record):** the claim "the other six parse via the SDK with no cap at all" was inaccurate. All six uncovered servers except `machines` build their handler with `createMcpHandler` from `@modelcontextprotocol/server` 2.4.0 (`apps/mcp/news/worker.js:1`, `repo:1`, `research:1`, `network:1`, `calculators:1`, `packages:1`), whose default `maxBodySize` is 4 MiB (4194304 bytes) — the exact figure the live probe returned. So the workers *do* have a downstream cap; `machines` additionally enforces its own explicit `readMcpRequestBody`. This does not change the finding — the SDK cap fires only *after* the Gen-side parse (the kill point), and the amplification in Gen happens regardless — but it retires the "6 workers should adopt readMcpRequestBody" defense-in-depth follow-up as already-satisfied-by-default (the SDK's 4 MiB equals `MCP_MAX_BODY_BYTES`); the follow-up reduces to a style preference, not a gap.

# Issue #340: Non-POST MCP Proxy Bodies Bypass the #21564 Cap; composio Worker Parses Every Method Unbounded

- **Severity**: High (authenticated single-request memory exhaustion of the shared Connectors MCP isolate — availability)
- **Target**: `gen.pollinations.ai/src/routes/mcp.ts`, `apps/mcp/composio/worker.js`
- **Base Commit**: `upstream/main` @ `0f70a86577` ("fix(mcp): cap every proxied MCP request body (#21564)")
- **Fix Branch**: `solution340-mcp-nonpost-body-cap` (`441ad4906a`, off `origin/main`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/393 (fork `main`; the fine-grained PAT lacks upstream PR scope — same fallback as all prior rounds; upstream creation attempted first and 403-blocked)
- **Relationship**: the method-bypass residual of the **issue 160 / issue 94** family (`bodyLimitedMcpServers` 8-of-15 registry drift) after upstream #21564 landed its POST-only fix at HEAD. Not a duplicate: issue 94's fix caps POST, issue 160's addendum explicitly reasoned "composio's own `request.clone().json()` … is uncapped but composio **is** in the Gen set, so the edge caps it" — true only for POST; issue 85/86's composio cap branch is unmerged and framed around the POST batch pre-check; issue 211 is composio *upstream fetch* hygiene (disjoint); issue 274's mcp.ts portion was superseded by #21564. Corpus-wide grep for non-POST/method-bypass coverage in the MCP proxy: no hit.

## Root Cause

Two links, both verified at `0f70a86577`:

### A. The cap is mounted on `.post` only, but the proxy forwards bodies for every method

`gen.pollinations.ai/src/routes/mcp.ts`:

```ts
.post("/mcp/:serverId", async (c, next) => {   // :276 — the only capped route
    c.var.auth.requireUser();
    return limitMcpBody(c, next);
})
.all("/mcp/:serverId", async (c) => {          // :280 — PUT/PATCH/DELETE/… land here, uncapped
```

`requestForMcp` (mcp.ts:89-92) forwards `request.body` for every method except GET/HEAD, and the `.all` handler's JSON inspection (mcp.ts:287-295) also runs for POST only — so a `PUT`/`PATCH`/`DELETE` body is streamed to the backend with **no bound at the edge**. #21564's commit message ("cap every proxied MCP request body") is true for POST only.

### B. The composio worker parses the body whole for **every** method

`apps/mcp/composio/worker.js` (pre-fix):

```js
payload = await request.clone().json().catch(() => null);   // :410-415 — method-agnostic, unbounded
```

`proxyRouter` forwards bodies upstream only for POST (`worker.js` `body: isPost ? request.body : undefined`), but the local `clone()` tee + full UTF-8 string + `JSON.parse` buffer ≈ 2–3× the body in the isolate regardless. All 14 sibling backends are safe for non-POST (`readMcpRequestBody` returns `{}` without reading; the SDK classifies POST only; computer 405s non-POST) — **composio is the sole memory-exhaustion victim**.

## Impact

`pollinations-composio-mcp` is service-binding-only (`wrangler.jsonc`: `workers_dev: false`, no routes); the only attacker-reachable path is gen's `POST|PUT|PATCH|… /mcp/composio` with any valid free-tier API key (auth runs before the handler, same trust level as the pre-#21564 POST bug). A single `PUT` with a ≥ ~64 MiB JSON body (the platform documents ~100 MiB bodies elsewhere) deterministically exceeds the 128 MiB workerd isolate limit via the clone-tee + parse, killing the shared Connectors isolate (error 1102) — every concurrent Connectors (Gmail/GitHub/Sheets/Slack tools) user's in-flight request dies with it. Repeatable well within the per-key edge budget (`gen/wrangler.toml` 600 req/10 s); no billing hold blocks a non-POST (`message = null` skips all `tools/call` billing paths), so there is no cost to the attacker. This is the exact family the bounty already graded High (issues 94, 160, 85) — same mechanism, same auth posture, surviving #21564 via a method trick.

## Safe Offline Reproduction (RED → GREEN, $0 live spend, bounty key unused)

Per the new `SECURITY.md` testing boundaries (PR #22075): minimal proof, no load, own key only — demonstrated entirely offline.

1. **Route chain (hono 4.13.23, the version pinned in `gen/package.json`)** — faithful replica of the verbatim registration chain (`/tmp` harness): on pristine `0f70a86`, a streamed 16 MiB `PUT`/`PATCH`/`DELETE` to `/mcp/composio` returns 200 and the service binding **receives all 16,777,216 bytes** (cap would be 4,194,304); subpaths (`/mcp/:id/messages`, `/sse`) 404 unproxied; auth-before-cap order confirmed (unauthenticated oversized → 401). With the fix, the same requests 413 before any forwarding (32/32 replica checks; script: `scripts/routing-test-green339.mjs` pattern).
2. **Real composio worker (direct `createWorker` invocation, its own test-harness shape)** — pristine: a 16 MiB `PUT`/`PATCH` is fully buffered+parsed (~50 ms `JSON.parse`, worst case per issue 94's CPU measurement) before answering. Patched: non-POST bodies are **never read**; a 16 MiB POST stops reading ~4.4 MiB in and answers `413`; a 2 KiB POST is parsed, routed and forwarded byte-identical.
3. **Committed regression tests (RED on pristine main, GREEN on the branch)**:
   - `gen.pollinations.ai/test/mcp-proxy.test.ts` — new: oversized streamed `PUT`/`PATCH`/`DELETE` → `413 PAYLOAD_TOO_LARGE` before forwarding (RED on pristine: forwarded, backend mock chokes → 500); small `PUT` still forwarded intact to the binding (echoed payload matches). Suite: **79/79**.
   - `apps/mcp/composio/worker.test.js` — new: non-POST body never read (counting stream; forwarded request carries no body), oversized POST → `413` before parsing or proxying with zero upstream calls, small POST unchanged. Suite: **19/19** (16 pre-existing + 3).
4. `tsc --noEmit` clean (2,718 files); biome clean; adjacent suites unaffected (gen `docs.test.ts` 34/34, enter `integrations.test.ts` 3/3).

## Fix (minimal, two layers)

1. **`gen.pollinations.ai/src/routes/mcp.ts`** — mount the existing `limitMcpBody` via `.use("/mcp/:serverId", …)` instead of `.post(…)`, so the shared 4 MiB cap covers **every** body-bearing method. `bodyLimit` is a no-op for bodyless GET/HEAD (hono reads only when a body exists), so the public catalog, server-card routes and SSE semantics are unaffected; `requireUser()` and auth-first ordering are preserved verbatim. +6 lines including the explanatory comment.
2. **`apps/mcp/composio/worker.js`** — new `readRouterPayload()`: parse the payload for POST only, through the shared `MCP_MAX_BODY_BYTES` (imported from `shared/mcp-request.ts`), mirroring the sibling `readMcpRequestBody` pattern (machines/exa/ffmpeg/visuals). Non-POST methods carry no JSON-RPC message and are never forwarded with a body, so they are not read at all. On overshoot: answer `413 "Payload Too Large"` without parsing, deliberately **without** `reader.cancel()` — cancelling one branch of the clone tee blocks until the other branch is consumed (verified: hangs in undici), and hono's own `bodyLimit` takes the same no-cancel path. Small POSTs keep byte-identical forwarding (`request.body` still streamed as sent — large JSON numbers are not re-encoded).

Behavior notes: batch refusal, invalid-JSON→`400 Invalid MCP request`, empty-body handling, `initialize`/`tools/call` routing and usage receipts are all unchanged; a non-POST body can no longer trigger `initialize` session creation (strictly more correct per the MCP Streamable HTTP transport, which carries no message on DELETE).

Defense-in-depth observation (not fixed here, out of minimal scope): composio's `handleManagement` also has a bare `await request.json()` (`worker.js` pre-fix :364) — unreachable with attacker-sized bodies because gen rewrites every proxied path to `/` and enter sends schema-validated ≤100-char bodies; worth bounding if the management surface ever grows.

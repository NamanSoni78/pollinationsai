# Issue 140 — The sandbox API buffers unbounded request bodies: `readJson`/`forward` read `c.req.text()` with no cap on the authenticated `/alpha/e2b` routes

- **Severity:** Medium (availability — authenticated isolate-OOM DoS on the shared gen worker; requires `account:machines`, which any signed-in user can grant to their own key)
- **Affected:** `gen.pollinations.ai/src/routes/e2b.ts:179-193` (`forward`: `await c.req.text()` before relaying), `:204-211` (`readJson`: `await c.req.text()` before parsing), mount `:988` (`.route("/", sandboxApi(false, edgeRateLimit, auth()))`) — upstream `pollinations/pollinations` main @ `dadff5460` (2026-11-29)
- **Fix branch:** `solution140-e2b-sandbox-body-limit` (`46c1111da`, off `dadff5460`) — fork PR [#156](https://github.com/NamanSoni78/pollinationsai/pull/156)
- **Dedup:** the body-cap family covers media (`issue100`), enter (`issue105`/`issue110`), MCP (`issue85`/`issue94`), the body-limit gate itself (`issue117`) — none touches the E2B routes (`git grep -l "e2b" issues/` returns only `issue97`, the models-status/edge-limiter finding). This is the exact site round 48's W48-H subagent recorded as a handoff: *"e2b.ts JSON routes (forward()/readJson()) buffer unbounded request bodies before parsing (authenticated isolate-OOM DoS, sandbox-discord.ts already caps at 64 KiB — next round)"*.

## Root cause

The sandbox API takes small JSON bodies (template, timeouts, port shares), but both body readers are unbounded:

```ts
async function forward(c: E2bContext, search = ...) {
    const body = c.req.method === "GET" ? "" : await c.req.text();   // no cap
    ...
}
async function readJson<T>(c: E2bContext): Promise<Partial<T>> {
    const text = await c.req.text();                                 // no cap
    ...
}
```

Body-consuming routes: `POST /sandboxes` + `/v2/sandboxes` (create), `POST .../timeout`, `POST .../connect` (both versions), `PUT .../ports/:port` (readJson); and the `ownerOnly` proxy legs `POST .../pause`, `PUT .../network` (forward). All sit behind `auth()` + `requireSandboxAccess` (`requireUser` + `requireAccountPermission(c, "machines")`) — a permission any user can grant their own key (`/grant?permission=machines`, pinned by the existing e2b test at `test/e2b.test.ts:491-497`).

One oversized body is buffered into a JS string before any validation runs; Cloudflare's 100 MB edge ceiling is far above the isolate's 128 MB, so a large-enough body kills the shared isolate (the `error code: 1102` class from issue 12/100), taking unrelated users' requests with it. The sibling `sandbox-discord.ts` proxy caps its body at 64 KiB (`MAX_BODY_BYTES`, `readBody` with stream cancel) — the E2B routes never got the same treatment.

## Safe reproduction (deterministic offline; $0 live)

`gen.pollinations.ai/test/e2b.test.ts` (new test, full worker + stubbed E2B):

| Leg | Unpatched `dadff5460` | Fixed |
|---|---|---|
| `POST /v2/sandboxes` with a 300 KiB `metadata` value | **201** — body fully buffered, parsed, forwarded to E2B | **413**, E2B never called |
| `POST /sandboxes/:id/pause` with a 300 KiB body (the `ownerOnly` → `forward` relay leg) | forwarded to E2B (204) | **413** |
| control: normal small bodies | 201 | 201 (unchanged) |

RED on unpatched main: `expected 201 to be 413` (the oversized create succeeds, `e2b.sandboxes` records it).

## Fix (`solution140-e2b-sandbox-body-limit`)

- `SANDBOX_MAX_BODY_BYTES = 256 KiB` + hono `bodyLimit` mounted in the `sandboxApi` chain (`.use("*", ...authenticate, requireSandboxAccess, sandboxBodyLimit)`), the same pattern as `mcp.ts`/`textBodyLimit`. hono's bodyLimit short-circuits on a declared `Content-Length` without reading, and for streamed bodies re-provides a buffer bounded at `maxSize`, so `readJson`/`forward` keep working unchanged.
- 256 KiB is generous headroom over E2B's own metadata limits and every body these routes take; the keeper mount (`sandboxApi(true, authFromSnapshot(payer))`) gets the same cap for uniformity.

## Verification

- RED on unpatched main: **1 failed** (oversized create returns 201) → GREEN with the fix: `test/e2b.test.ts` **39/39** (38 pre-existing + 1 new).
- `test/azure-sandboxes.test.ts` **10/10**, `test/sandbox-discord.test.ts` **10/10** (adjacent sandbox surfaces unchanged).
- gen `tsc --noEmit` clean.
- Live probes: **$0** (offline stubbed-E2B tests only).

## Notes for reviewers

- The cap is enforced after auth, so unauthenticated floods are still the edge limiter's job (`EDGE_RATE_LIMITER` 600/10 s per key); this closes the authenticated memory amplifier.
- A per-route `validator("json", ...)` schema would also bound fields, but hono's validator buffers the whole body first — the byte cap has to run before it, which is what the middleware mount does.

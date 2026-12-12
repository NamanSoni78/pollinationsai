# Issue 274: Partial MCP & Missing Proxy JSON Body Limits (Worker OOM DoS) + FFmpeg MCP DNS-Rebinding SSRF & Missing Timeout

- **Severity:** High (Gateway Worker OOM DoS & SSRF via DNS Rebinding)
- **Component:** `gen.pollinations.ai/src/routes/mcp.ts`, `gen.pollinations.ai/src/routes/proxy.ts`, `apps/mcp/ffmpeg/{wrangler.jsonc,worker.js}`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution274-mcp-proxy-body-limits-and-ffmpeg-ssrf` (`45cc030`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/342

## Root Cause
1. `gen.pollinations.ai/src/routes/mcp.ts` gated `limitMcpBody` behind a partial `bodyLimitedMcpServers` set that omitted 7 registered servers and unknown `:serverId` paths, while `.all("/mcp/:serverId")` called `c.req.raw.clone().json()` before checking `getMcpServerDefinition(serverId)`.
2. `gen.pollinations.ai/src/routes/proxy.ts` omitted `textBodyLimit` before `validator("json", ...)` on `POST /3d/:prompt` and `POST /v1/images/generations`.
3. `apps/mcp/ffmpeg/wrangler.jsonc` omitted `"global_fetch_strictly_public"`, and `fetchSource()` in `worker.js` omitted `AbortSignal.timeout`.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend) in Node 18 and added regression tests in `gen.pollinations.ai/test/mcp-proxy-and-ffmpeg-hardening.test.ts`.

## Remediation
- Applied `limitMcpBody` unconditionally to all `POST /mcp/:serverId` requests in `mcp.ts`.
- Added `textBodyLimit` before JSON validation on `POST /3d/:prompt` and `POST /v1/images/generations` in `proxy.ts`.
- Enabled `"global_fetch_strictly_public"` in `apps/mcp/ffmpeg/wrangler.jsonc` and added `AbortSignal.timeout(15_000)` to `fetchSource` in `apps/mcp/ffmpeg/worker.js`.

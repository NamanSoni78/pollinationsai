# Issue 209: Code-Agent Outbound Worker SSRF & Over-Broad Same-Origin `ag_` Credential Attachment

- **Severity:** High (SSRF + caller account/key metadata disclosure)
- **Target:** `enter.pollinations.ai/src/services/code-agent-outbound.ts:7-17`, `enter.pollinations.ai/src/routes/account.ts:1311-1315, 2754-2762`
- **Fix Branch:** `solution209-code-agent-outbound-ssrf-and-path-scope` (`8d873ee`, based on `upstream/main` `55c52b2`)

## Root Cause
1. `handleCodeAgentOutbound` attached `Authorization: Bearer ag_...` to **any** path on `context.origin` (`https://gen.pollinations.ai`), including proxied `/account/key`, `/account/profile`, and `/account/apps`, which accepted `ag_` tokens and leaked caller identity and API key metadata.
2. Cross-origin requests called bare `fetch(request)` with no URL policy (`https:` / private IP / platform-zone checks) and default `redirect: "follow"`.

## Impact
An untrusted public code agent could read caller identity, GitHub username, and parent API key metadata from `/account/*`, or issue SSRF requests to private IPs, plaintext HTTP, or other `*.pollinations.ai` / `*.pollinations.app` platform endpoints.

## Offline Verification (RED -> GREEN)
Tested offline via Node 18 + `esbuild` bundle directly importing `handleCodeAgentOutbound`:
- **RED (`55c52b2`):** `/account/key`, `http://127.0.0.1/internal`, and `https://enter.pollinations.ai/api/account/profile` all returned `200` and invoked `fetch`; external requests used `redirect: "follow"`.
- **GREEN (`8d873ee`):** 5/5 assertions pass — blocked destinations return `403` with 0 `fetch` calls; `/v1/responses` attaches `Bearer ag_run` with `redirect: "manual"`; public HTTPS external requests succeed without `authorization` and with `redirect: "manual"`.

## Fix
- Restricted same-origin `context.authorization` to allowlisted generation/MCP/balance paths (`/v1/`, `/mcp/`, `/image/`, `/text/`, `/audio/`, `/video/`, `/3d/`, `/alpha/audio/`, `/models`, `/account/balance`), returning `403` for other paths.
- Validated cross-origin URLs with `validateUserMediaUrl`, enforcing HTTPS on default port `443`, blocking platform-zone/internal host suffixes, and setting `redirect: "manual"`.
- Added defense-in-depth `c.var.auth.agentRun` `403` checks to `GET /account/profile` and `GET /account/key`.
- Expanded `enter.pollinations.ai/test/code-agent-outbound.test.ts`.

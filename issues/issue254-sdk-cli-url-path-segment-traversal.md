# Issue 254: Dot-Segment (`.` / `..`) URL Path Traversal in SDK & `polli-cli` Account Resource Builders

- **Severity:** Medium (Client-Side Path Traversal / Wrong-Endpoint Destructive Requests in `@pollinations_ai/sdk` & `polli-cli`)
- **Component:** `packages/sdk/src/client.ts`, `packages/polli-cli/src/lib/api.ts`, `packages/polli-cli/src/commands/{sites,agents,my-models}.ts`
- **Base Commit:** `upstream/main` `4378408`
- **Fix Branch:** `solution254-sdk-cli-url-path-segment-traversal` (`a87545e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/277

## Root Cause
`encodeURIComponent(".")` returns `"."` and `encodeURIComponent("..")` returns `".."`. When interpolated directly into `/account/sites/${encodeURIComponent(name)}`, `/account/keys/${encodeURIComponent(id)}`, `/account/agents/${encodeURIComponent(id)}`, `/account/my-models/${encodeURIComponent(id)}`, or `sites.ts` upload file path segments, WHATWG URL normalization resolves `..` to parent endpoints before sending `PUT`/`POST`/`DELETE` requests.

## Safe Offline Verification (Unit Test)
Verified strictly offline (`$0` live spend; no live endpoints probed) in Node 18 and added regression tests in `packages/sdk/test/path-segment-validation.test.ts` and `packages/polli-cli/src/lib/path-segment.test.ts`:
- Confirmed empty strings, `"."`, `".."`, and NUL-containing strings are rejected before URL construction.
- Confirmed valid identifiers and slash-containing strings encode cleanly without escaping `/account/...`.

## Remediation
- Added `encodePathSegment(value, label)` to `packages/sdk/src/client.ts` and `packages/polli-cli/src/lib/api.ts`.
- Replaced raw `encodeURIComponent(...)` calls across `deploySite`, `deleteSite`, `revokeKey`, `sites.ts`, `agents.ts`, and `my-models.ts`.

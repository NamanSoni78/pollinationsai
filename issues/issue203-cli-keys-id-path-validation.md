# Issue 203 — Unencoded path injection in `polli keys update/revoke` and `revokeHarnessKeys`

- **Severity:** High (authenticated `PATCH`/`DELETE` request redirection via `../` or query/fragment injection in key IDs)
- **Affected (HEAD `55c52b2`):**
  - `packages/polli-cli/src/commands/keys.ts:310, 339`
  - `packages/polli-cli/src/harnesses/keys.ts:52`
- **Fix branch:** `solution203-cli-keys-id-path-validation` (`71b24ec`, off `origin/main` `55c52b2`) — fork PR [#231](https://github.com/NamanSoni78/pollinationsai/pull/231)
- **Dedup:** Checked `issues/` through #199; #138 covered SDK model kind path injection, #177 covered `sandbox/e2b.ts` sandbox ID validation, and #193 covered 404 orphan handling on harness revoke — none validated or encoded `id` in `commands/keys.ts` or `harnesses/keys.ts`.

## Root cause

`commands/keys.ts` (`update` and `revoke`) and `harnesses/keys.ts` (`revokeHarnessKeys`) interpolated `id` directly into `/account/keys/${id}` without single-segment validation or `encodeURIComponent`. Under WHATWG URL normalization in `fetch()`, an `id` containing `../` or `?`/`#` redirects an authenticated `PATCH` or `DELETE` request (carrying the user's `Authorization: Bearer sk_...` header) to arbitrary endpoints on `gen.pollinations.ai`.

## Safe offline verification ($0 live spend)

Verified via offline Node `node --test` (`test_203.mjs`):
- **RED on pristine `55c52b2`:** Both `commands/keys.ts` and `harnesses/keys.ts` interpolate raw `/account/keys/${id}` without regex validation or `encodeURIComponent`.
- **GREEN on `solution203-cli-keys-id-path-validation` (`71b24ec`):** Both files enforce `/^[A-Za-z0-9_-]+$/` and `encodeURIComponent(id)`, rejecting traversal/query characters (`../sites/prod`, `abc?x=1`) before issuing any HTTP request.

## Fix

Added single-segment `/^[A-Za-z0-9_-]+$/` validation and `encodeURIComponent(id)` in `packages/polli-cli/src/commands/keys.ts` (`update` and `revoke`) and `packages/polli-cli/src/harnesses/keys.ts` (`revokeHarnessKeys`).

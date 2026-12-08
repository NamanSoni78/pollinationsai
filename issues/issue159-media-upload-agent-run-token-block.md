# Issue 159 — agent-run tokens (`ag_`) pass the media upload gate: a 30-minute delegated generation credential gains account-attributed media writes, public-gallery publication and custom-ID squatting in the owner's namespace

- **Severity:** High (auth scope bypass / cross-account write; the token's documented contract is "generation spend only, models-only scope, never let an agent manage the owner's account" — `shared/auth/api-key.ts:533-541`)
- **Affected (upstream `main` @ `19642bc2c4`):** `media.pollinations.ai/src/index.ts` — `POST /upload` (`:657-668`) is the only key-gated route that calls `checkCallerKey` directly instead of `verifyOwnerKey`, and its gate checked only the *resolved key type*:
  ```ts
  if (authResult.type !== "secret") { … 403 }
  ```
  An agent-run token inherits its parent key's `type: "secret"` (Enter's `GET /api/account/key` answers `ag_` with `200 {valid:true, type:"secret", userId:<parent>}` — pinned by `enter.pollinations.ai/test/account-key.test.ts:402-409` and mirrored in the media harness's `KEY_IDENTITIES` mock, `media.pollinations.ai/test/integration.test.ts:162-169`). The sibling gate `verifyOwnerKey` (`src/index.ts:269`) blocks `ag_` explicitly:
  ```ts
  if (auth.type !== "secret" || apiKey.startsWith(AGENT_RUN_TOKEN_PREFIX)) { … 403 }
  ```
  and is used by `GET /media/mine` (:1278), `DELETE /media/:id` (:1344), `POST /:id/remove` (:1406), `POST /:id/extend` (:1473) — the upload route, which deliberately allows user-less `sk_` keys and therefore bypasses `verifyOwnerKey`, was missed when the `ag_` block was added.
- **Delivery path to a third party:** every non-`proxy` community endpoint (external agents and managed code agents — `usesAgentRunToken`, `shared/community-endpoints.ts:1018-1020`) receives the caller's fresh `ag_` token as its wire credential (`gen.pollinations.ai/src/text/communityEndpoint.ts:182-188`), so an operator of any agent-style community listing holds live `ag_` tokens bound to each caller's key for up to 30 minutes per invocation.
- **Fix branch:** `solution159-media-upload-agent-run-token-block` (off `upstream/main` `19642bc2c4`) — fork PR [#181](https://github.com/NamanSoni78/pollinationsai/pull/181) (upstream PR creation remains 403-blocked by the token's `pull_requests:read` scope; re-point on request once a `pull_requests:write` token is provided)
- **Dedup / lineage:** not covered by the registry (issues 1-158): issue 5/118 filed the *executor-side* agent restrictions and MCP identity isolation; issue 147 filed agent-run *rate limits*; no prior finding covers the media worker's upload gate (the media worker's own tests document the sibling design intent — "Agent run tokens are handed to generated code, so they can't delete the owner's media even though they report 'secret'", `integration.test.ts:3558-3564` — and `gen.pollinations.ai/src/docs/account.md:5` carries a stale claim that `ag_` "carry the same account permissions as the key", which the code strips everywhere except this gate).

## Root cause

The upload route gates on the *resolved key type* ("secret"), which an agent-run token inherits from its parent key, while every other owner route on the same worker additionally checks the raw `ag_` prefix. The `ag_` block was added to `verifyOwnerKey` during the issue-era hardening, but the one route that bypasses `verifyOwnerKey` — upload, which deliberately allows user-less `sk_` keys — was missed.

## Impact

During the token's ≤30-minute validity, an operator of any agent-style community endpoint can replay a caller's `ag_` token against `POST https://media.pollinations.ai/upload` (`Authorization: Bearer ag_…`) and:

- upload arbitrary files (multipart/raw, each within the per-file caps — up to 400 MiB raw) **attributed to the victim's account** (`ownerUserId` catalog row + R2 `customMetadata.userId`), consuming the victim's per-account `UPLOAD_RATE_LIMITER` quota and appearing in their private library;
- **publish to public galleries** via `tags` (content published through the victim's account identity);
- **squat custom IDs** in the victim's `u_<sha256(userId)>_<id>` namespace (`index.ts:989-1001`), 409-blocking the victim's own later use of a chosen ID;
- the victim cannot clean up with a delegated credential: delete/remove/extend require a real `sk_` key or dashboard session.

Net: a credential whose documented contract is "generation spend only" gains persistent, account-attributed media writes. (Generation spend via `ag_` is by design; media upload is not.)

## Safe reproduction (deterministic, offline; $0)

The media worker's integration harness already models this identity exactly (`KEY_IDENTITIES.ag_alice: {valid:true, type:"secret", userId:"user_alice"}`). One new test next to the existing `ag_` delete test:

```ts
it("POST /upload with an agent run token returns 403 like every other owner route", async () => {
    const res = await uploadViaForm("ag_alice", { tags: ["ag-token-upload"] });
    expect(res.status).toBe(403);           // RED on main: 200 (upload succeeds, attributed to user_alice)
    expect(res.body).toMatchObject({ error: "Uploading media requires a secret (sk_) API key" });
});
```

**RED on `upstream/main` `19642bc2c4`:** `expected 200 to be 403` — the upload succeeds and is attributed to the parent account. **GREEN on the fix branch:** 403 with the sibling error text. Live-probe spend **$0** (fully offline; no production request made — the community-operator scenario is code-verified from the delivery path, not exercised).

## Fix (fork PR #181)

Mirror `verifyOwnerKey`'s check in the upload gate (`media.pollinations.ai/src/index.ts`):

```ts
if (authResult.type !== "secret" || apiKey.startsWith(AGENT_RUN_TOKEN_PREFIX)) {
    return c.json({ error: "Uploading media requires a secret (sk_) API key" }, 403);
}
```

**Verification:** RED→GREEN as above; media suite **112/112** (111 existing + 1 new); `tsc --noEmit` clean (the 2 pre-existing errors — `src/index.ts:216` Uint8Array/ArrayBuffer, `shared/observability/request-inputs.ts:139` instanceof — verified byte-identical on unpatched HEAD). The stale `ag_` claim in `gen.pollinations.ai/src/docs/account.md:5` is noted for the docs sweep; the fix does not depend on it.

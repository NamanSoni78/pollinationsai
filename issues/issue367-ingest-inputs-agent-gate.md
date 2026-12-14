# Issue 367 — The #22590 image-input ingest surface resolves agent-run tokens to the parent identity: `ag_` keys store up to 16 x 20 MiB inputs per request into the parent's Media namespace and spend the parent's upload quota, without the parent's secret key

- **Severity:** Medium (quota theft + pre-billing R2 writes on the newest upload surface; strictly weaker than the filed instances of the class — no library rows, no gallery publication, no custom-ID squatting — but the repo's own established line is that uploads require a secret `sk_` key, and the chat-offload leg already rejects this exact token class)
- **Affected:** upstream `main` @ `a0b911142` — `gen.pollinations.ai/src/middleware/multipart-inputs.ts` (the `idKey()` helper at `:10-16` resolves `requireUser()` to the parent identity for `ag_` tokens; the multipart leg calls `ingestMultipart` at `:86` and the large-JSON leg `ingestJson` at `:54`, both without an agent-run check; the storage namespace `inputIdKey(BETTER_AUTH_SECRET, userId, appKeyId)` and the parent-keyed `UPLOAD_RATE_LIMITER` bucket (100/min, keyed `userId`, `media.pollinations.ai/src/media-upload.ts:83-98`) are the impact surface). Route mounts: `/v1/images/edits` (fileFields `image`/`image[]`, `routes/proxy.ts:1428-1440`) and `/v1/images/generations` (jsonFields `image`, `:1363-1371`).
- **Fix branch:** `solution367-ingest-inputs-agent-gate` (off upstream/main `a0b911142`) — fork PR [#440](https://github.com/NamanSoni78/pollinationsai/pull/440) (MERGED into fork/main `4eb8fa586`; PR #438, its first delivery, was closed during the index race and superseded by #440). Upstream PR creation remains blocked by the token's scope — standing protocol.

## Root cause

Upstream #22590 ("stream large image inputs into Media instead of gen memory") introduced `ingestInputs`: multipart files and large-JSON data URLs are offloaded into Media's `i_` object store under an **owner-scoped** HMAC namespace, and the per-account `UPLOAD_RATE_LIMITER` is checked pre-read (`uploadLimited`) — the anonymous leg is correctly gated (`requireUser()` inside `idKey()` runs before any body byte reaches Media; harness-proven in the round-172/173 ledger entry's subagent-A and re-verified here).

But the middleware never checks **how** the caller authenticated. An `ag_` agent-run token — the identity model issues 13/159 established — resolves `requireUser()` to the **parent** user and `c.var.auth.apiKey` to the parent key, so the ingest legs store into the parent's namespace and consume the parent's rate-limit bucket while the parent's secret key never left the account holder. The fork's chat-offload leg already rejects this class (`large-chat-body.ts`, the issue-284 gate: `ag_` → 403 "Large inline media offload requires a secret (sk_) API key"); the two new ingest legs joined the fleet without the same gate. The sibling round-172 wave audited this exact file's anonymous leg and the 32 MiB `textBodyLimit` ordering but left the agent-run leg unflagged; this session's subagent-2B harness then proved the bypass first-hand.

## Attack (offline RED-verified against pristine upstream; no network spend, no credentials)

`ingest-inputs-agent-gate.test.ts` (new, 4 tests) signs an `ag_` token for a parent test key via `signAgentRunToken` and drives the real route chain through `SELF.fetch`:

1. **Multipart leg (RED on pristine):** `POST /v1/images/edits` with a PNG `image` part and a `model` field, `Authorization: Bearer ag_...` → the request proceeds through ingest and `env.MEDIA.has(i_<HMAC(inputIdKey(secret, parentUserId, null), "image/png\0" + sha256(bytes))>)` is **true**: the file landed in the parent's namespace. With the gate: **403** and the object does not exist.
2. **Large-JSON leg (RED on pristine):** `POST /v1/images/generations` with a > 1 MiB `data:image/png;base64,...` `image` field → same parent-namespace store on pristine; **403** with the gate.
3. **Secret-key control (GREEN both):** the same multipart edit under the parent `sk_` key still stores — the gate does not break the legitimate path.
4. **Anonymous control (GREEN both):** no auth → 401 before any Media RPC (pre-existing, unchanged).

**Impact arithmetic** (capped by the 32 MiB `textBodyLimit` on `/v1/images/*` and the 16-file/20 MiB-per-file ingest limits): ≈ 32 MiB stored per request at the 100/min per-account bucket ≈ 3.35 GB/min ingress, ~9.6 TB steady-state over the 2-day `i_` R2 lifecycle (~$144/mo storage) — the same bound the round-172/173 entry computed for the ingest legs. An agent run can spend the parent's quota and park invisible (non-library, non-gallery) objects in the parent's namespace for two days; the parent never learns unless they watch their rate-limit refusals.

## Safe reproduction

Offline only: run `npx vitest run test/image/ingest-inputs-agent-gate.test.ts` in `gen.pollinations.ai` against pristine upstream `a0b911142` (tests 1-2 fail: parent-namespace storage happens) and against the fix branch (4/4 pass). No live probes, no bounty-key spend.

## Fix

`requireSecretKey(c)` — a 403 `Uploaded inputs require a secret (sk_) API key` when `c.var.auth.agentRun` is set — invoked on both ingest legs in `multipart-inputs.ts`, **after** the small-JSON early return (`content-length <= 1 MiB` non-multipart bodies return `next()` unchanged) so agent runs that never upload keep generating, which is their intended purpose. Mirrors the fork's issue-284 chat gate message-for-message.

## Verification (RED → GREEN)

- **RED** (pristine `a0b911142`): 2/4 — both `ag_` uploads store into the parent namespace.
- **GREEN** (fix branch, then fork/main after PR #440 merge): 4/4; siblings `edits-multipart-types` + `imageDownload` + `imageTransform` 44/44; `tsc --noEmit` 0 errors; post-merge composed fork/main re-verified (`ingest-inputs-agent-gate` 4/4 + `large-chat-body` 10/10 + `image-preparse-body-limits` 4/4 = 18/18, tsc 0).

## Dedup

- **issues 13 / 159 / 284** — the agent-run upload class (library rows, gallery publication, chat-offload pre-validation writes). This is the same *class* on a *new* surface: the repo's convention treats a new-surface instance as a new number (issue 76 as a new instance of issue 67's class), and the impact here is strictly weaker than the filed instances (quota theft only) — recorded honestly rather than inflated.
- **issue 361** — anonymous large-body parse; different leg (unauthenticated), orthogonal fix, both live on this file.
- **issue 223** — multipart wire drain; different mechanism (byte accounting), untouched here.
- Ledger grepped: no prior entry covers `multipart-inputs.ts` / `ingestMultipart` / `ingestJson` for agent-run tokens; the sibling round-172 entry explicitly records its subagent-A stopping at the anonymous leg of this file.

## Notes for review

The index for this issue was raced twice: sibling rounds 175/177 claimed 365 (quest closing-reference, PR #432) and 366 (OAuth linking demo, PR #434) while this fix was being built against a "next free 365" ledger tip; the first delivery (PR #438) was closed during the race and re-delivered as PR #440 with the reindexed branch `solution367-ingest-inputs-agent-gate`. Delivered the same round from the same audit: **reland106** (MediaUpload.put byte cap, lost in the #22590 rewrite; fork PR #433 MERGED) and **reland203** (CLI key-id path validation, superseded by the #22666 rewrite; fork PR #439 MERGED) — sibling round 178's independent re-merge wave (issues 16/68/118, PRs #435-#437) confirms the lost-fix class was systemic across the two big upstream rewrites.

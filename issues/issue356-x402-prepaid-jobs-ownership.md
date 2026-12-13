# Issue 356 — All x402 prepaid keys resolve to the shared holding account, so the async-jobs ownership gate (`ownerIds.includes(user.id)`) collapses across buyers: any prepaid buyer can read any other prepaid buyer's job status, error text and result media — the exact "even if they can guess the request hash" disclosure the DO's own comment promises to prevent

- **Severity:** High (cross-buyer confidentiality break on paid generations across the entire prepaid population; the prepaid key's per-key wallet budget isolates spend but never read access)
- **Affected (upstream `95915e530f`, 2026-12-13):**
  - `enter.pollinations.ai/src/routes/x402-keys.ts:133` `const holdingUserId = c.env.X402_HOLDING_USER_ID` + `:218-223` `preparePurchase(c.env, c.executionCtx, id, holdingUserId, purchaseKey)` — **every** prepaid key is created under the shared holding account (`shared/auth/api-key-creation.ts` `createApiKeyForUser({userId: holdingUserId, ...})`; `wrangler.toml:255` pins the live holding id). #21996's merged diffstat touches only the refusal paths (account routes/MCP/realtime/media) — the commit message's "each purchase now creates its own account" leg did NOT land
  - `gen.pollinations.ai/src/durable-objects/GenerationCoordinator.ts:182-183` `submit()` records `ownerIds = [...previous, job.auth.user.id]`; `:210-212` `status(userId)` returns the record iff `record.ownerIds.includes(userId)` — the holding user id is the same for every prepaid buyer, so membership is shared across the whole prepaid population
  - `gen.pollinations.ai/src/routes/jobs.ts:47-48` `ownedJob()` passes `c.var.auth.requireUser().id` (the holding user for a prepaid key) to `status()` — both `/v1/jobs/:id` and `/v1/jobs/:id/result` (result media download) gate through it
  - The detection helper already exists and is #21996's own: `shared/auth/api-key-metadata.ts` `isPrepaidKey(apiKey)` (`metadata.createdVia === "x402"`, set at issuance by `api-key-creation.ts` `baseMetadata`)
- **Fix branch:** `solution356-x402-prepaid-jobs-ownership` (`8b1ad35f33`, off `upstream/main 95915e530f`) — **PR:** [#417](https://github.com/NamanSoni78/pollinationsai/pull/417)
- **Dedup / lineage:** issue 212 covers stale-`ownerIds` refusal leakage — a different defect (this is the prepaid shared-account collapse, live only since the x402 program); no ledger entry covers x402 + jobs. The #21996 commit message itself documents the holding-account hazard ("one buyer's overrun could spend another buyer's credit and all buyers shared one request limit") — the merged shape fixed the refusals and left this read-isolation leg open.

## Root cause

The jobs DO identifies owners by account, and the x402 design routes every prepaid key through one account. The `status()` gate therefore answers "is this caller the holding account" — true for every prepaid buyer — instead of "did this buyer submit this job".

## Impact

- Buyer B (any prepaid key) reads buyer A's job status, error text, and **downloads A's generated media** once B knows the job id. Job ids are content hashes (route description: "Only accounts that submitted that job can read it" is the broken promise): popular/public or seeded requests are guessable (free-riding on someone else's paid generation without ever submitting), and any id leak (logs, referers, shared links) directly hands over the result.
- Error text on failed jobs can echo request parameters (model, prompt fragments in provider errors) — an oracle on other buyers' requests.

## Safe offline verification ($0 live spend, deterministic)

New DO-level test `separates prepaid buyers who share the holding account` in `gen.pollinations.ai/test/generation-coordinator.test.ts` (fixture: two prepaid keys `prepaid-a`/`prepaid-b` under `user: "holding-user"`, `apiKey.metadata.createdVia = "x402"`):

- **RED on pristine `95915e530f`:** the prepaid identity contract is unmet — the object-identity `status({userId, prepaidKeyId})` returns null for the legitimate buyer (pristine signature treats the argument as a user id), and the pristine route's `status("holding-user")` call demonstrably returns any prepaid buyer's record (the leak, asserted through the branch's identity API).
- **GREEN on branch:** coordinator **33/33**, async-jobs + generation-deduplication **24/24**. Controls pin the semantics: buyer B sees nothing (`prepaid-b` poll of A's job → null), identical prepaid submission still **joins** the shared record (`ownerKeyIds: ["prepaid-a","prepaid-b"]` — the documented dedup design "identical requests share one upstream generation and one charge" is preserved), a normal account keeps plain user-id membership, and an unrelated account still gets null.
- `tsc --noEmit` **0 errors** (pristine parity); `biome check` clean.

## Fix (fork PR #417)

- `AsyncJobRecord` gains optional `ownerKeyIds?: string[]` — absent on records with no prepaid submitter; every finish/error re-put spreads `...record`, so the array survives the record lifecycle; old records (24h TTL) lack it and are invisible to prepaid callers (fail-closed).
- `submit()` records the submitting prepaid key id (`isPrepaidKey(job.auth.apiKey)` → `job.auth.apiKey.id`).
- `status(owner: string | {userId, prepaidKeyId?})` — a prepaid caller's visibility is decided by key-id membership alone (never by the shared holding user id); bare-string and non-prepaid callers keep the exact pristine semantics.
- `ownedJob()` passes `{userId, prepaidKeyId: apiKey.id}` when the authenticated key is prepaid (the `isPrepaidKey` wiring into gen auth is already proven in production by #21996's shipped mcp-proxy/realtime tests).

**Spend:** `$0` live (100% offline DO-level tests; bounty key untouched).

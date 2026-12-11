# Issue 193 — harness-key revocation conflates a per-account 404 with "already revoked": after an account switch, `polli harness <id> off` affirms "Revoked" while the minted key stays live

- **Severity:** Medium (credential-lifecycle integrity in the official CLI: a revocation security control affirmatively reports success for a key it did not revoke; the orphaned key can be long-lived when minted without limits)
- **Affected (all read on `adffd917bb`, landed by #21556's refactor):**
  - `packages/polli-cli/src/harnesses/keys.ts:53-55` — `revokeHarnessKeys` catches the DELETE failure and special-cases 404 as "already expired or revoked": the id is not pushed to `failed`, so it is counted in the revoked return value and dropped from the local record silently
  - `packages/polli-cli/src/commands/harness.ts:52-55` — `runOff` prints `Revoked <label>'s Pollinations key.` whenever `revokeHarnessKeys(...) > 0`, so the 404 path affirms revocation
  - `enter.pollinations.ai/src/routes/account.ts:2525-2531` (ambiguity source) — `DELETE /account/keys/:id` scopes the lookup to the caller (`and(eq(apikeyTable.id, id), eq(apikeyTable.referenceId, user.id))`), so a key minted under **another** account 404s while remaining live there; the response carries nothing that distinguishes "not yours" from "gone"
- **Fix branch:** `solution193-cli-revoke-404-orphan` (`967a94b755`, off `upstream/main` `adffd917bb`) — fork PR [#220](https://github.com/NamanSoni78/pollinationsai/pull/220)
- **Dedup:** the round-101-era in-flight audit of #21556's earlier `--session` state noted only "revoke after pure device-flow login is a no-op; TTL backstop" — different mechanism, and the landed refactor resolved it (`loginWithDeviceFlow` now `storeKey`s). No ledger entry covers the 404 conflation; issue 116 (x402 keys unrevokable, FK 500) is the server-side family and distinct. The sibling rounds 105/106 adjudicated the `a583f8c703..adffd917bb` tail only on the quests-catalog side (#21979); the CLI key-limits commit's revocation semantics were not audited before this round.

## Root cause

1. **Client-side:** the 404 special-case assumes "not found" can only mean "already expired or revoked" — true only while the caller is the account that minted the key. The CLI's credential source is switchable without re-running `on` (`polli auth login`/`--with-token`, `POLLINATIONS_API_KEY`, or `POLLINATIONS_ENV=staging` flipping the credentials store with it), so `off` and the `on`-replaces-previous revoke routinely run under a different account than the mint did.
2. **Server-side:** the DELETE is per-account-scoped for ownership safety (correct in itself) and returns the same 404 for "key belongs to someone else" as for "key was already revoked" — the caller cannot distinguish the two from the response.
3. **Consequence:** on the wrong-account path the CLI (a) counts the id as revoked, (b) drops it from `~/.pollinations/harness-keys.json` — the record `off` would need to retry, and (c) affirms "Revoked". A key minted without `--expires-in` inherits the login's expiry (`account.ts:2136-2140`) and can be long-lived: the user rotates machines/accounts believing the harness keys revoked, while each stays live on its minting account until manually revoked from the dashboard.

## Safe repro (deterministic offline; live probes $0)

`packages/polli-cli/src/harnesses/keys.test.ts` — the mock now mirrors the server's per-account scoping (each minted id records the authorization header that minted it; a DELETE under a different authorization 404s exactly as `eq(apikeyTable.referenceId, user.id)` would):

1. `resolve({ expiresIn: "600" })` mints `key-1` under `sk_mac_login` (recorded in the store).
2. `setKeyOverride("sk_other_login")` — the user switches accounts.
3. `revokeHarnessKeys(ctx, "pi", ["key-1"])` — **RED on unpatched `adffd917bb`: resolves to `1`** (expected `0`), `revoked` stays `[]` server-side, the store is emptied, no warning prints. **GREEN with the fix:** resolves to `0`, the record is dropped, and the warning names the id, both readings of the 404, and the manual escape.

Full-suite evidence: keys.test.ts **RED 1 failed / 17 passed → GREEN 18/18**; whole polli-cli suite **523 passed / 1 skipped (51 files)** unchanged from baseline; `tsc --noEmit` 0 errors; `biome check` clean.

## Fix

Split the 404 from hard failures in `revokeHarnessKeys`:

- 404 (`absent`) → `printWarn` that the key was not found under the current account — it may already be revoked or expired, **or minted under a different account and still live there; run `polli keys revoke <id>` from that account (or the dashboard) to be sure**; drop the record (a retry under the same account would deterministically 404 again);
- the revoked return value excludes `absent` (and `failed`), so `runOff`'s "Revoked …" line only prints for keys actually deleted server-side;
- hard failures keep the existing keep-and-retry semantics untouched.

# Issue 316 — `saveCredentials` leaves a pre-existing loose `~/.pollinations/credentials.json` world-readable while storing the fresh `sk_` account key

- **Severity:** Medium-High (secret exposure — full account key readable by co-resident users after a mode-flattening home copy/restore; same exposure class as issue 268, via file mode instead of argv)
- **Affected (HEAD `4378408`):**
  - `packages/polli-cli/src/lib/config.ts:35-43` — `saveCredentials` writes with `writeFileSync(..., { mode: 0o600 })`; Node applies `mode` **only at file creation**, so a pre-existing file keeps its old permissions
  - Contrast: `packages/polli-cli/src/harnesses/fs.ts:57-64` — `writeTextAtomic` always writes a fresh `0600` temp file and renames; every other CLI secret store (harness keys, MCP client configs) goes through it — `credentials.json`, the actual account key, is the sole store without the always-enforced guarantee
  - `packages/polli-cli/src/testing/file-mode.ts` — the suite's `expectOwnerOnly` helper only ever checks fresh writes, so the gap is invisible to CI
- **Fix branch:** `solution316-cli-credentials-owner-only-mode` (`fc75ebf6`, off `origin/main` `4378408`) — fork PR [#356](https://github.com/NamanSoni78/pollinationsai/pull/356)
- **Dedup:** no issue/branch/PR covers permission enforcement on pre-existing credential stores (greps over the issue ledger + WORKLOG: issue 268 is argv keys on MCP install; WORKLOG lines 3162/7834 are fresh-write "credentials.json 0600" verifications only; no solution branch named mode/permission/credentials). Distinguished from issues 203/254/298/299 (path traversal), 243 (zip), 255/301 (deadlines).

## Root cause

`writeFileSync(path, data, { mode })` only applies `mode` when the file is **created**; an existing file's permissions are left untouched. `polli auth login` therefore only guarantees `0600` on the first-ever write of `~/.pollinations/credentials.json`. Real-world precondition: home-directory copies/restores that flatten modes (`scp -r` without `-p`, `rsync` without `-a`/`-p`, FAT/exFAT archives, naive backup tooling) leave a `0644` `credentials.json` behind; the next `polli auth login` writes the fresh `sk_` account key into it, still `0644`.

On multi-user hosts (shared dev servers, university/lab machines, CI runners with shared home volumes) any co-resident user can then read the account key and spend the balance. The CLI's own bar is `writeTextAtomic` (fresh `0600` temp + rename) — used by every other secret store in the package — and its test helper `expectOwnerOnly` only asserts fresh-write modes, so the suite never catches the pre-existing-file case.

## Safe repro (non-destructive, offline, $0 spend — no live API, no GitHub state)

| Check | Result on unpatched `origin/main` |
|---|---|
| Pre-create `credentials.json` at `0644` in a temp `$HOME`, call `saveCredentials({ apiKey: "sk_TEST_SECRET" })` | file mode stays **0644** with the secret inside (scratch harness: RED — "credentials.json mode is 644, not 0600") |
| Same precondition, write via the repo's own `writeTextAtomic(path, text, 0o600)` | mode enforced **0600** (control — the repo's own bar holds under the identical precondition) |
| New `packages/polli-cli/test/credentials-owner-only-mode.test.mjs` on pristine HEAD | **RED** — pre-existing-loose-file case fails |
| Same suite on the fix branch | **GREEN 3/3** (re-login enforces 0600, fresh login 0600, key persisted for the next command) |

## Fix

1. `chmodSync(CREDENTIALS_FILE, 0o600)` after every write in `saveCredentials` (comment documents Node's creation-only `mode` semantics) — covers the staging variant through the same `CREDENTIALS_FILE` path; on win32 `chmodSync` is a harmless read-only-bit no-op, matching `expectOwnerOnly`'s platform policy.
2. Regression test `packages/polli-cli/test/credentials-owner-only-mode.test.mjs` (zero-dependency `node --test`, imports the real `../src/lib/config.ts`): pre-existing-loose-file, fresh-file, and key-persistence cases; POSIX-only assertions skipped on win32.

No behavior change for the normal first-login flow (file already `0600`); no schema, path, or deadline logic touched.

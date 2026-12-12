# Issue 309: Predictable PID Temp File Without `O_EXCL` in `polli-cli` Harness Atomic Writes

- **Severity:** High
- **Base Commit:** `43784088` (`upstream/main`)
- **Affected Files:** `packages/polli-cli/src/harnesses/fs.ts` (lines 57–64), `packages/polli-cli/src/harnesses/snapshot.ts` (lines 62–74)
- **Fix Branch:** `solution279-polli-cli-harness-atomic-temp-file` (`0ad4aab2`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/335

## Root Cause
`writeTextAtomic()` writes harness configs containing plaintext API keys and pre-change snapshots to a predictable path (`.${basename(path)}.${process.pid}.tmp`) using default `writeFileSync` flags (`O_CREAT | O_TRUNC` without `O_EXCL`). If that temp path already exists as a symlink or a file with looser permissions (e.g., `0o644`), `writeFileSync` follows the symlink (clobbering its target) or preserves the looser permissions without tightening to `0o600`, and `renameSync` failures leave plaintext secret temp files orphaned on disk. `restoreFiles()` in `snapshot.ts` used the same predictable PID temp name for symlink restoration.

## Safe Verification (Offline Unit Tests)
Verified offline via `esbuild` + `node --test` against `packages/polli-cli/src/harnesses/fs.ts` and `snapshot.ts` (`4/4` passing):
- Pre-existing symlink at `.${basename}.<pid>.tmp` is not followed; sentinel target remains untouched and final config is a regular `0o600` file.
- Pre-existing `0o644` file at the predictable temp path does not weaken the final `0o600` permissions.
- When `renameSync` fails (target is a non-empty directory), the newly created temp file is unlinked cleanly.
- `restoreFiles()` restores symlinks cleanly even when the predictable PID temp path already exists.

## Fix
Introduced `uniqueTempPath()` using `crypto.randomBytes(8)`, opened temp files with `flag: "wx"` (`O_CREAT | O_EXCL | O_WRONLY`), explicitly enforced `chmodSync(tmp, fileMode)` on POSIX, and added `try/catch` cleanup unlinking `tmp` on failure in both `fs.ts` and `snapshot.ts`.

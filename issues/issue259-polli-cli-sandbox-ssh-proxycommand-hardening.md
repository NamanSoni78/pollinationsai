# Issue #259: Sandbox SSH `ProxyCommand` Shell Injection, Config Permissions, and Unbounded `envd` Connect RPC Reads (`packages/polli-cli/src/commands/sandbox/ssh.ts`)

- **Severity:** High
- **Target:** `packages/polli-cli/src/commands/sandbox/ssh.ts`
- **Base Commit:** `upstream/main` @ `4378408`
- **Fix Branch:** `solution259-polli-cli-sandbox-ssh-proxycommand-hardening` (`2a712a6`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/274

## Root Cause

1. **OpenSSH `ProxyCommand` shell metacharacter injection & path expansion (`setupSsh`):**
   - `setupSsh()` wrote `Host *.polli` with double-quoted executable paths (`"${process.execPath}" "${realpathSync(process.argv[1])}"`) and an unquoted `%h` token into `~/.pollinations/ssh/config`, and prepended `Include ~/.pollinations/ssh/config` to `~/.ssh/config`.
   - OpenSSH executes `ProxyCommand` via `/bin/sh -c` on POSIX systems. On OpenSSH versions prior to 9.6 without CVE-2023-51385 backports, a crafted hostname ending in `.polli` (for example from a malicious `git` submodule or `ssh://` URL) has shell metacharacters in `%h` expanded by `/bin/sh -c` **before** `polli sandbox proxy` runs its `/^[a-z0-9-]+$/` check.
   - Additionally, double-quoting `process.execPath` and `scriptPath` allows `/bin/sh -c` to expand `$`, backticks, or `"` if either path contains those characters.
   - `~/.pollinations/ssh/config` was written without explicit `0o600` permissions.

2. **Unbounded `envd` Connect RPC fetch and unchecked frame slicing (`runAsRoot`):**
   - `fetch(`${sandboxUrl(s, 49983)}/process.Process/Start`, ...)` lacked an `AbortSignal.timeout(...)` and `redirect: "error"`.
   - Non-OK responses called `await res.text()` without a byte cap, and OK responses called `await res.arrayBuffer()` without a byte cap.
   - Connect RPC frame decoding sliced `body.subarray(at + 5, at + 5 + length)` without verifying `at + 5 + length <= body.length` or rejecting trailing truncated frame headers.

## Safe Offline Reproduction & Verification

- **Transpile check:** `esbuild` cleanly transpiled `packages/polli-cli/src/commands/sandbox/ssh.ts` and `packages/polli-cli/src/commands/sandbox/ssh-config.test.ts` with zero errors.
- **Unit tests (`ssh-config.test.ts`):** Verified `hasSshInclude`, `posixShellQuote`, `renderSshConfig` (Linux & Windows), and `parseConnectFrames` (valid frames, truncated frame payload, truncated trailing header).
- **Real OpenSSH (`OpenSSH_9.2p1 Debian-2+deb12u10`) + `/bin/sh -c` check:**
  - `ssh -G -F <generated_config> abc-123.polli` exited `0` and resolved `proxycommand` to `'/opt/node $v22/bin/node' '/home/dev'\''s/polli.js' sandbox proxy '%h'`.
  - Multi-label (`sub.abc.polli`) and metacharacter hostnames (`a;id.polli`, `a'b.polli`, `a$USER.polli`, `$(id).polli`, `` `id`.polli ``, `a|id.polli`, `a&id.polli`) never matched `ProxyCommand`.
  - `/bin/sh -c` preserved `$v22`, `` `id` ``, and `'` literally under `posixShellQuote`.
- **Live spend:** `$0` (100% offline verification).

## Fix Summary

- Added `posixShellQuote()` and `renderSshConfig()` to single-quote POSIX `execPath`, `scriptPath`, and `'%h'` and harden the `Host` directive with multi-label and shell metacharacter negations (`*.polli !*.*.polli "!*'*" !*;* !*|* !*&* !*$* !*`* !*<* !*>* !*(* !*)* !*\*` on POSIX; Windows-appropriate negations `!*^* !*%*` + `"%h"` on `win32`).
- Set `0o600` permissions on `~/.pollinations/ssh/config` via `writeFileSync(..., { mode: 0o600 })` and `chmodSync(SSH_CONFIG, 0o600)`.
- Hardened `runAsRoot()` with `redirect: "error"`, `AbortSignal.timeout(60_000)`, `readBoundedBytes()` (4 KiB error cap / 16 MiB response cap with stream cancellation), and `parseConnectFrames()` bounds checks.
- Added unit tests in `packages/polli-cli/src/commands/sandbox/ssh-config.test.ts`.

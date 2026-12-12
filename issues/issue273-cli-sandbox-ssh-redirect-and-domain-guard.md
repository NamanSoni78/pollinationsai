# Issue 273 — Cross-Origin Redirect `x-access-token` Leak, Unvalidated `sandboxUrl` Injection & Unbounded `envd` Read (`polli-cli`)

- **Severity:** High (root-privileged sandbox token exfiltration + arbitrary host injection)
- **Affected:** `packages/polli-cli/src/commands/sandbox/ssh.ts:58-88` (`sandboxUrl`, `runAsRoot`)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution257-cli-sandbox-ssh-redirect-and-domain-guard` (`b6e4f3d`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/300

## Root Cause

1. `sandboxUrl()` interpolates unvalidated `s.sandboxID` and `s.domain` directly into `https://` and `wss://` URLs (e.g., `evil.com/.adcproxy.io` satisfies `.endsWith(".adcproxy.io")`).
2. `runAsRoot()` calls `fetch()` with default `redirect: "follow"`, no `AbortSignal.timeout`, and unbounded `res.arrayBuffer()` / `res.text()`. Under WHATWG Fetch / `undici`, cross-origin redirects strip `Authorization` but preserve custom headers like `x-access-token`.

## Impact

A redirected `envd` endpoint or crafted `s.domain` can exfiltrate `s.envdAccessToken` (root execution token) or `e2b-traffic-access-token` to an arbitrary origin, or hang/OOM the CLI process.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile of `packages/polli-cli/src/commands/sandbox/ssh.ts` (`0` errors).
- Offline `node --test` (`1/1` pass) verifying strict regex rejection of malformed `sandboxID`/`domain` values and `redirect: "error"`, `AbortSignal.timeout`, and `readBoundedBuffer` wiring.

## Fix

- Validate `s.sandboxID` (`/^[a-z0-9-]+$/i`) and `domain` (strict DNS hostname regex) in `sandboxUrl()`.
- Enforce `redirect: "error"`, `signal: AbortSignal.timeout(60_000)`, and bounded `readBoundedBuffer()` (`4 MiB` response / `64 KiB` error) in `runAsRoot()`.

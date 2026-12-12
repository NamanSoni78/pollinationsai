# Issue 220 — Windows PowerShell Command Injection via Unicode Single Quotes in `playAudio()` (`polli-cli`)

- **Severity:** Medium–High (local OS command execution on Windows)
- **Affected:** `packages/polli-cli/src/lib/play.ts:20-38, 54-65`
- **Base commit:** `pollinations/pollinations` `main` @ `c936d1f` (2026-12-12)
- **Fix branch:** `solution220-polli-cli-play-powershell-env-arg` (`3e0b6ca`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/244

## Root Cause

On Windows (`win32`), `playAudio()` interpolates `resolve(f)` directly into a PowerShell `-Command` string inside single quotes and escapes only ASCII `'` (`U+0027`) via `.replace(/'/g, "''")`. PowerShell's lexer also treats Unicode single-quote variants (`U+2018`, `U+2019`, `U+201A`, `U+201B`) as interchangeable single-quote string delimiters.

## Impact

When `polli gen audio --play` runs on Windows in a directory or with an `--output` path containing a Unicode single-quote character, the literal terminates early inside `-Command` and subsequent path text is parsed as PowerShell code.

## Safe Offline Verification (`$0` live spend)

- Transpiled `packages/polli-cli/src/lib/play.ts` with `esbuild` (`0` errors).
- Verified via offline `node --test` (`1/1` pass) that the compiled Windows command string is completely static (`$p.Open([uri]$env:POLLI_AUDIO_PATH);`) and receives the resolved path solely via `env.POLLI_AUDIO_PATH`.

## Fix

- Extend `Player` with optional `env?: (file: string) => NodeJS.ProcessEnv`.
- Pass `POLLI_AUDIO_PATH: resolve(f)` via `spawn(..., { env })` and replace the interpolated PowerShell `-Command` string with a static script referencing `$env:POLLI_AUDIO_PATH`.

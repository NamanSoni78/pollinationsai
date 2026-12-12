# Issue #268: `polli mcp install` Passes the Minted `sk_` API Key in Child-Process argv (Claude Code, Gemini CLI, Amp)

- **Severity**: Medium-High (local credential exposure, CWE-214 / CWE-598)
- **Target**: `packages/polli-cli/src/mcp/clients.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution268-mcp-client-install-no-argv-keys` (`724a1733d0`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/288
- **Filing note**: recorded as below-gate in Round 125's ledger ("deferred-queue leftover… real fix is env-var passing"); promoted this round because (a) the CLIs have no env-var indirection for headers — the correct parity fix is direct config writes, now empirically verified against the real CLIs, (b) the registry already files this weight class of local-CLI security (issue 220, PowerShell arg injection in the same package), and (c) the exposure is a paid-platform credential with budget-bearing permissions, not a cosmetic hygiene item. Round 122's deferred queue originally flagged it as a verified candidate.

## Root Cause

The `claude-code`, `gemini`, and `amp` adapters were `cliClient`s: they spawned the vendor CLI with the freshly minted Pollinations key **as a command-line argument**:

```ts
// claude-code & gemini addArgs:
[...,"--header", `Authorization: Bearer ${key}`]
// amp addArgs:
["mcp","add", server.id, server.url, "--header", `Authorization=Bearer ${key}`]
```

spawned via `spawn.sync(command, args)` (`run()`, `packages/polli-cli/src/mcp/clients.ts` at HEAD: claude 680-691, gemini 766-777, amp 809-816). Process arguments are world-readable on multi-user systems (`/proc/<pid>/cmdline` on Linux, `ps` everywhere), and leak into crash dumps, process accounting, and CI job transcripts. On shared dev boxes, university servers, or CI runners, any co-resident local user can harvest the user's `sk_` key during every `polli mcp install` — a credential that spends real Pollen and (for app keys) carries account-scoped permissions. The Codex adapter in the same file demonstrates the platform's own bar: its key goes to `~/.codex/.env` via `--bearer-token-env-var` env-file indirection, never argv.

## Safe Offline Reproduction (RED, $0 live spend)

Bundle `clients.ts` with `cross-spawn` external, monkey-patch `spawn.sync` to record invocations, run `install()` for the three adapters with a stand-in key:

```
claude mcp add --scope user --transport http pollinations https://api.pollinations.ai/mcp/pollinations --header Authorization: Bearer sk_secret_bounty_key_1234567890   <<< KEY IN ARGV
gemini mcp add --scope user --transport http pollinations https://api.pollinations.ai/mcp/pollinations --header Authorization: Bearer sk_secret_bounty_key_1234567890   <<< KEY IN ARGV
2/2 invocations carry the API key in world-readable argv
```

(amp's identical code path throws at CLI-presence preflight in the sandbox; the argv construction is the same three lines.) Additionally verified **empirically against the real CLIs** — `claude` 2.1.346 and `gemini` 0.73.0 installed in scratch HOMEs — that the config entries this fix writes are byte-compatible with what the CLIs themselves write:

- Claude Code → `~/.claude.json`: `{"mcpServers": {"<id>": {"type": "http", "url": ..., "headers": {"Authorization": "Bearer ..."}}}}`
- Gemini CLI → `~/.gemini/settings.json`: `{"mcpServers": {"<id>": {"url": ..., "type": "http", "headers": {...}}}}` (note: 0.73 uses `url`, not `httpUrl`)
- Amp → `~/.config/amp/settings.json`: `{"amp.mcpServers": {"<id>": {"url": ..., "headers": {...}}}}` (official docs shape)

## Fix

Convert the three adapters from `cliClient` to `jsonClient` (the battle-tested path used by cursor/vscode/copilot/windsurf/cline/kiro/warp/zed/pi in the same file): write the config file directly with `writeJsonObject` (atomic, `0600`), so **no child process is spawned at all** and the key only ever lands in the user-owned config file. Old CLI-written entries remain recognized for reinstall, key recovery, and removal (`isOwnedEntry` matches on the `url` field all three CLIs write); foreign entries are never clobbered; installs no longer require the vendor CLI on PATH. `jsonTableIds` (only used by the three converted adapters) is removed; `cliClient` stays for Codex.

## Verification

- Offline RED→GREEN: unpatched adapters leak the key in argv (above); patched adapters spawn **zero** child processes (regression test with a `vi.spyOn(spawn, "sync")` recorder) and write the three verified config shapes.
- Migration test: CLI-written legacy entries (exact shapes above) recover their key, reinstall over it, and remove only Pollinations-owned entries; foreign entries survive untouched.
- Full `packages/polli-cli` suite: **554/554 green** (552 pre-existing + 2 new); `tsc --noEmit` clean. The pre-existing "real Claude CLI" integration test (claude on PATH) passes against the direct-write path.
- Live spend: **$0** (npm registry access to install the vendor CLIs for format verification only; no pollinations.ai API calls).

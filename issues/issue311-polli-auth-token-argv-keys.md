# Issue 311 — `polli auth login --token` passes the `sk_` API key in process argv (local credential exposure)

- **Severity:** Medium–High (CWE-214/598 — network credential in command-line argument)
- **Affected:** `packages/polli-cli/src/commands/auth.ts:264-284` unpatched (`login` command, `--token <key>` hidden option)
- **Base:** upstream `pollinations/pollinations` main @ `4378408810` (2026-12-12)
- **Fix branch:** `solution311-polli-auth-token-argv-keys` — fork PR [#369](https://github.com/NamanSoni78/pollinationsai/pull/369)

## Root cause

```ts
.addOption(
    new Option("--token <key>", "Secret API key (sk_) for direct auth").hideHelp(),
)
...
if (opts.token) {
    await authenticateWithKey(assertApiKey(opts.token));
}
```

`polli auth login --token sk_1Cma...` places the budget-bearing `sk_` key in the process argv. Any co-resident user on a shared dev box, university server, or CI runner harvests it via `/proc/<pid>/cmdline` or `ps` output. `.hideHelp()` only suppresses documentation, not argv exposure. The command already contains the correct pattern — `--with-token` reads the key from stdin (`readStdinToken`, `printf '%s' "$KEY" | polli auth login --with-token`) — and issue 268 converted three MCP client installs to config-file writes for exactly this class. No corpus entry covers `auth login --token` (issue 268 covers `src/mcp/clients.ts` only).

## Safe repro (non-destructive)

1. `grep -a sk_ /proc/<pid>/cmdline` while a `polli auth login --token sk_...` process runs (or `ps auxww` on any box). Offline observation only; no API calls needed.
2. Post-patch: `polli auth login --token x` → commander rejects unknown option (`error: unknown option '--token'`), and `--help` no longer lists it.

## Fix

Remove the `--token` option and its `opts.token` branch entirely; `--with-token` (stdin) becomes the sole scripted path, alongside device-flow login. `tsc --noEmit` clean on the package.

## Verification

- `tsc --noEmit` on `packages/polli-cli`: 0 errors.
- Behavior: unknown-option rejection is commander's default; `--with-token` and device flow unchanged.

## Index accounting

Consumed **311** (branch `solution311-*` absent from live `ls-remote` before push; issue docs ended at 310). Sibling branches/PRs untouched.

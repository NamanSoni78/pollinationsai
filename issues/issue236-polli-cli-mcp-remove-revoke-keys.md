# Issue 236: `polli mcp remove` Leaves Dedicated Minted API Keys Active

- **Severity:** Medium
- **Affected Files:**
  - `packages/polli-cli/src/commands/mcp.ts` (`runRemove`)
- **Fix Branch:** `solution236-polli-cli-mcp-remove-revoke-keys` (`ef9d1c9`)
- **Base Commit:** `origin/main` (`4090ef7`)

## Root Cause
`polli mcp install` mints a dedicated secret API key recorded under `mcp-${client.id}` via `resolveHarnessKey()`, but `runRemove()` in `packages/polli-cli/src/commands/mcp.ts` only removed local client config entries and never called `revokeHarnessKeys()`.

## Impact
After a user runs `polli mcp remove <client>` expecting access to be torn down, the minted `sk_` API key remains valid on the user's account indefinitely (and can still be reused if previously copied or exposed).

## Fix
Imported `revokeHarnessKeys` in `packages/polli-cli/src/commands/mcp.ts` and called `await revokeHarnessKeys(context(), \`mcp-${client.id}\`)` inside `runRemove()` whenever no Pollinations MCP servers remain installed for that client.

## Offline Verification
- Bundled `packages/polli-cli/src/commands/mcp.ts` with `esbuild` and verified in Node 24 (`test_236.mjs`):
  - **Before (RED):** `commands/mcp.ts` neither imported nor called `revokeHarnessKeys`.
  - **After (GREEN):** `runRemove()` revokes `mcp-${client.id}` keys once all Pollinations MCP entries are removed from the client, and bundles cleanly.
- **Live-probe spend:** `$0` (strictly offline).

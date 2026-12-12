# Issue 323: Group Member Authorization Bypass on Telegram Text Permission Replies

- **Severity:** High (Authorization Bypass)
- **Component:** `apps/mama-barbara/barbara/telegram/server.ts`
- **Upstream Base Commit:** `43784088107b9af211337ad930a1a113ddd15287`
- **Fix Branch:** `solution316-mama-barbara-telegram-permission-reply-auth` (`42b40b6a6`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/364

## Root Cause

`apps/mama-barbara/barbara/telegram/server.ts` explicitly documents (lines 453–456) that Claude Code tool-permission prompts are **DM-only and allowlist-only**: groups are excluded because group members have not passed explicit DM pairing.

However, in `handleInbound()` (lines 1024–1044):
- Text replies matching `PERMISSION_REPLY_RE` (`/^\s*(y|yes|n|no)\s+([a-km-z]{5})\s*$/i`) were intercepted whenever `INJECT_TMUX` was `false` (standard MCP channel mode), relying on the incorrect assumption that `gate()` had already dropped non-allowlisted senders.
- In `group` and `supergroup` chats, `gate()` (lines 299–317) returns `{ action: 'deliver', access }` for **any** group member whenever `policy.allowFrom` is empty—the default when `OWNER_IDS.size > 0` and no per-group allowlist is configured.
- Because `handleInbound()` checked neither `chatType === 'private'` nor `access.allowFrom.includes(String(from.id))`, any non-allowlisted member of a group chat containing the bot could emit `notifications/claude/channel/permission` (`allow` or `deny`) via a text reply.
- Additionally, `callback_query:data` (line 784) checked `access.allowFrom.includes(senderId)` without verifying `chatType === 'private'`.

## Offline Unit Test Verification

Verified offline (`$0` live spend, no live network probes) using `esbuild` + `node --test`:
- Added `apps/mama-barbara/barbara/telegram/permission-reply.test.ts` covering:
  1. Non-allowlisted group member text replies -> rejected (`null`).
  2. Allowlisted user text replies sent inside `group`, `supergroup`, `channel`, or `undefined` chat types -> rejected (`null`).
  3. Non-allowlisted DM sender text replies -> rejected (`null`).
  4. Allowlisted DM sender with `BARBARA_INJECT=tmux` -> rejected (`null`).
  5. Allowlisted DM sender in standard MCP mode (`allow` and `deny`) -> parsed cleanly.
  6. `isAuthorizedPermissionSender` for `callback_query:data` -> enforces `chatType === 'private'` and `access.allowFrom.includes(senderId)`.
  7. Static assertion that `server.ts` delegates to `parseAuthorizedPermissionReply` and `isAuthorizedPermissionSender` rather than calling `PERMISSION_REPLY_RE.exec(text)` directly.
- Result: **7/7 tests passing** and `server.ts` transpiles cleanly via `esbuild`.

## Remediation

- Added `apps/mama-barbara/barbara/telegram/permission-reply.ts` exporting `isAuthorizedPermissionSender()` and `parseAuthorizedPermissionReply()`.
- Updated `handleInbound()` and `callback_query:data` in `apps/mama-barbara/barbara/telegram/server.ts` to enforce both `chatType === 'private'` and `access.allowFrom.includes(senderId)` before honoring any permission approval or denial.

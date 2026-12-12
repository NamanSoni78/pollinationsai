# Issue 214: React SDK Chat Transport Replays Unvalidated `response.output` as Top-Level Input

- **Severity:** High (cross-turn prompt/role history poisoning from untrusted agents)
- **Target:** `packages/sdk/src/react/chat-transport.ts:89-98, 196-199`
- **Fix Branch:** `solution214-sdk-react-chat-transport-output-sanitization` (`c6af5f5`, based on `upstream/main` `55c52b2`)

## Root Cause
`responseEventChunks` stored `event.response?.output` verbatim into `messageMetadata.output`, and `toResponsesInput` spliced that unvalidated array directly into the top-level `input` sent on subsequent turns. An untrusted agent could emit `{ type: "message", role: "system" | "developer" | "user", ... }` or non-MCP tool items that would be replayed verbatim on every future turn (React SDK counterpart to CLI issue #175).

## Offline Verification (GREEN 3/3)
Bundled `packages/sdk/src/react/chat-transport.ts` with `esbuild` and verified `sanitizeAssistantOutput` strips `system`/`developer`/`user` messages, non-`mcp__` `function_call` items, and unpaired `function_call_output` items while preserving `assistant` messages and paired `mcp__` tool calls/outputs.

## Fix
Added `sanitizeAssistantOutput` and applied it both when storing `messageMetadata.output` and when replaying it in `toResponsesInput`.

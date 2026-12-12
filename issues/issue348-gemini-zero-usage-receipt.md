# Issue 348 — Gemini Live / Gemini Transcribe: a genuine zero-token usage receipt is rejected as a missing one, killing the session mid-turn

- **Severity:** Medium (session-availability defect on the Vertex realtime family; money-neutral — zero usage correctly bills $0; the mirror-image of the realtime proxy's zero-total rule that upstream PR #22088 introduced on the Azure/OpenAI path)
- **Affected:** `gen.pollinations.ai/src/routes/geminiLiveUsage.ts` (`vertexUsage.totalTokenCount: count.positive()`) and its two consumers: `gen.pollinations.ai/src/routes/geminiLiveEvents.ts` (`finish()` throws "Gemini Live turn ended without valid provider usage.") and `gen.pollinations.ai/src/routes/geminiTranscribeEvents.ts` (throws "Missing transcription receipt") — upstream `pollinations/pollinations` main @ `bdc4791f2c` (verified unchanged at the current tip `cb98fd569`)
- **Fix branch:** `solution348-gemini-zero-usage-receipt` (`756af7ec9`, off `origin/main bdc4791f2c`) — **PR:** [#407](https://github.com/NamanSoni78/pollinationsai/pull/407) (fork PR; upstream PR creation remains 403 for the token's scope, the standing fallback)
- **Dedup / lineage:** issue 66 filed the client-disconnect receipt loss (OpenAI realtime wire); issue 346 the abandoned-turn hold release (Gemini wire, PR #401); upstream open **#22088** introduced the zero-total-as-reported semantics on the Azure/OpenAI realtime path but does not touch `parseGeminiLiveUsage` — the Gemini adapters keep the reject-as-null gap even after it merges (verified in round 151's first-hand audit of the `sec/k8-claude` stack, which wires only `proxyRealtimeWebSockets`). No filed issue covers the Gemini zero-token receipt (verified against the full ledger). This issue completes the round-147 delivery that was interrupted mid-renumber (original PR #405 re-opened as #407 with identical commits under the corrected index).

## Root cause

`parseGeminiLiveUsage` required `totalTokenCount` to be **positive** (`count.positive()`). A provider receipt reporting a genuine zero-usage turn — all component counts zero (an empty or fully-cached turn) — therefore failed the schema and parsed as `null`, and both consumers treat `null` as a **provider error**:

- `geminiLiveEvents.ts` `finish()` throws `"Gemini Live turn ended without valid provider usage."` — killing the session mid-turn;
- `geminiTranscribeEvents.ts` throws `"Missing transcription receipt"`.

A zero-total report is zero usage, not a missing receipt — the same rule the realtime proxy applies to a `total_tokens: 0` report on the Azure/OpenAI path.

## Impact

- Any Vertex Gemini Live/Transcribe turn whose terminal `usageMetadata` legitimately reports zero tokens (empty turn, fully-cached input, or a provider-side all-zero component report) aborts the whole session with a spurious "provider error" after the turn's audio was already delivered.
- Money-neutral (zero usage bills $0 — correct); the impact is availability on the Gemini Live/Transcribe routes.

## Safe offline verification ($0 live spend, deterministic)

`gen.pollinations.ai/test/gemini-live-usage.test.ts`:

- two new accept-cases (explicit all-zero receipt; omitted optional components) are **RED on pristine `bdc4791f2c`** (2 of 10 fail — the zero-total receipt parses as `null` and surfaces the provider-error path) — re-verified this round in a throwaway worktree with the fix file reverted to pristine — and **GREEN on the fix branch** (10/10);
- a new reject row pins that a zero total over nonzero components is still unreconciled (the component-sum reconciliation `prompt + candidates + thoughts !== total → null` is preserved);
- a **missing** `totalTokenCount` still fails the schema (a truly absent receipt remains an error).
- Regressions (round-147 session, identical commits): `gemini-live-socket` + `gemini-tts` suites 28/28; `tsc --noEmit` clean; biome clean.

## Fix (fork PR #407)

One-line schema change: `totalTokenCount: count.positive()` → the shared nonnegative `count`, with a comment documenting the zero-total rule and its upstream #22088 mirror. Consumers need no change: with the parse succeeding, `finish()` completes the turn with `onUsage({})` and the Transcribe layer proceeds normally. Complements sibling issue 346 (PR #401, different defect, different files — this branch touches only `geminiLiveUsage.ts`, no overlap).

**Spend:** `$0` live (100% offline through the repo's own vitest harness; bounty key unused).

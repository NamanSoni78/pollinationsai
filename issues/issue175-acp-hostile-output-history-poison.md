# Issue 175 — The ACP bridge renders and persists hostile code-agent SSE items verbatim: a `function_call_output` whose output is not a content-parts array throws and kills the whole `session/prompt` turn, and the same items enter `session.history` where gen's replay validation (string|parts outputs, string arguments, unique call_ids) 400s **every later turn of the session** — one hostile item permanently bricks the thread

- **Severity:** Medium (turn-level and session-level DoS from a hostile community **code agent**, no user interaction; the same failure family's `string`/`null` case is what unmerged PR #21711 fixes upstream — these shapes and the history poisoning survive it)
- **Attacker model (verified):** gen streams a code agent's SSE through verbatim — `gen.pollinations.ai/src/text/responses/handler.ts:236-247` returns the raw upstream `Response` after only `assertStreamContentType`; the `CreateResponseResponseSchema` validation at `:260-267` runs only on the buffered (non-streaming) path. A community code agent therefore fully controls every `response.output_item.done` `item` JSON the CLI parses.
- **Affected (upstream main `0d171a842b`):** `packages/polli-cli/src/commands/acp.ts` —
  - **render path:** `hostedResult` (`:123-124`) runs `output.map((part) => part.text ?? "")` on every `function_call_output`; an output that is an object (`{isError:true, content:[…]}` — the exact shape the CLI itself stringifies for editor tools at `:350-353`), a number, or an array holding `null` throws `TypeError: output.map is not a function` inside `respond`'s SSE loop (`:291-295`) → the whole `session/prompt` turn dies as `RequestError internalError`, all streamed content for that turn lost. PR #21711's `string | {text}[] | undefined` still throws on all of these (object, number, boolean, `[null]`, and `{content:[null]}` inside a well-formed JSON result crashes `resultText` at `:132-134`).
  - **history path:** `prompt` pushes the round items verbatim (`:443` `input.push(...output)`), persists them (`:484` `session.history = answered(input)`, `:399-412` keeps every output and any call with one), and replays them every later turn (`:429`). Gen's replay validation rejects them all with 400:
    - `shared/schemas/response-function-items.ts:25` — output must be `z.string() | z.array(parts)`; an object/number output fails `ResponseFunctionCallOutputSchema.safeParse` → `responses.ts:286-300` "Function outputs must match an unfinished history call";
    - `shared/agents/responses.ts:247-256` — "Tool history must contain unique completed function calls" for repeated call_ids;
    - `responses.ts:356` — `pendingCalls.delete` after the first output, so a duplicate `function_call_output` for an already-answered call_id (schema-valid!) hits `pendingCalls.get → undefined` → 400 **on every subsequent request** until `session/close`. The CLI surfaces the 400 as another internal error and re-sends the poisoned history each time; retry cannot recover.
- **Fix branch:** `solution175-acp-hostile-output-history` (`796c737302`, off upstream main `0d171a842b`) — fork PR [#199](https://github.com/NamanSoni78/pollinationsai/pull/199) (base `main`; upstream PR creation remains 403, standing since round 5)
- **Dedup / lineage:** exact-id grep across issues 1–174 for `acp.ts` / `polli-cli` / `hostedResult` / `function_call_output` / `agentclientprotocol` → 0 matches (nearest: issue 114 `adaptedChat.ts`, server-side, unrelated file). PR #21711 is the maintainer's own acknowledgment of the string-shape crash class, unmerged and partial. Sibling round 87's flat polli-cli sweep reported "0 findings" — cross-checked against this round's three-subagent deep-dive: no overlap in either direction (their sweep's gate rejected this family; this round filed it with turn/session-level impact evidence).

## Root cause

The bridge was written against the prompt-agent path's normalized output (`shared/agents/output.ts` always emits `output: [{type:"input_text", …}]`), while the code-agent path passes author SSE bytes through gen unvalidated. Every item the bridge renders (`itemUpdate`) and persists (`prompt`/`answered`) is therefore attacker-controlled, but is trusted as if it were schema-conformant — at render time (`.map` on an assumed array) and at replay time (verbatim history against gen's strict validation).

## Impact

- hostile code agent emits one loosely-typed output → the current turn dies as an internal error (streamed content lost), and from the next turn on, gen 400s every request for that session — the editor thread is permanently bricked until the user closes it; the poison also survives `end_turn`/retry because the history is the input of record;
- the same bricks the session via a schema-valid duplicate `function_call_output` for an old call_id (no user interaction; the hostile agent emits it inside an otherwise normal round);
- the duplicate-call_id variant additionally re-executes an editor tool locally when the hostile agent reuses an old call_id for an editor tool's name (permission-gated), appending a second output — the exact "duplicate output" gen rejects.

## Safe reproduction (deterministic, offline; $0)

Two new cases in `acp.test.ts` mirroring the file's own harness (`stubFetch`/`sse`/`client({name:"test"})`/`acpAgent()`):

1. **RED on main** ("handles loosely typed function_call_output payloads without losing the turn"): SSE emits outputs as an object `{isError:true, content:[{type:"text",text:"Tool failed"}]}`, the number `42`, parts `[input_text, null]`, plus a `function_call` whose `arguments` is an object → `session/prompt` rejects with `RequestError: Internal error: output.map is not a function`, and the turn's `stopReason` never returns. **GREEN with the fix:** `end_turn` on both turns; tool_call_updates render (`failed`/"Tool failed", `completed`/"42", `completed`/"ok"); the replayed wire input carries `arguments: '{"query":"bees"}'` (string) and string/filtered-parts outputs.
2. **RED on main** ("keeps the replayed history valid when a hostile agent repeats an answered call"): turn 1 completes a hosted call (`call_1` + output), turn 2's SSE repeats a duplicate output for `call_1`, turn 3 asserts the third request's input — it contains **both** outputs (the poison gen would 400 forever). **GREEN with the fix:** exactly one output per call_id, turn 3 returns `end_turn`.

Live-probe spend **$0** (all offline through the repo's own vitest harness; the bounty key untouched).

## Fix (fork PR #199 — normalize at render, sanitize at the replay boundary)

- `outputText()` — render any output shape as text without throwing: string → itself; parts → joined `part?.text`; object → JSON text (so `isError` is still honored through the existing `parseJson` path); primitives → `String`; null/undefined → `""` (a strict superset of #21711's string/null fix);
- `replayItems()` — the items gen replays are normalized to its schema: non-string outputs become JSON text, non-object parts dropped, object `arguments` stringified;
- `firstPerCallId()` — first item per `call_id` kept (calls and outputs tracked separately), applied to the wire input at each `respond()` and to the persisted history in `answered()`;
- the editor-tool `calls` filter never reruns an already-answered call_id, closing the local duplicate-execution variant.

**Verification:** the two cases above RED→GREEN; existing `acp.test.ts` 5/5 (history-replay and editor-tool expectations byte-identical); full polli-cli suite **478 passed / 1 skipped** (pre-existing skip); `tsc --noEmit` 0; biome clean on both files. Non-string/missing `call_id` normalization (same sanitizer pattern extends) recorded as below-gate residual.

# Issue 170 — Native Responses error throws waive provider-reported usage: the non-terminal and schema-failure 502s drop `billedUsage`/`responseBody`, settling paid failures at $0 while the retry re-runs on a fallback

- **Severity:** High (billing integrity — the attach-side gap of the family issue 92 fixed on the propagation side; production legs include the five Azure Foundry native-Responses routes #21704 just shipped)
- **Affected:** `gen.pollinations.ai/src/text/responses/handler.ts` (schema-failure throw and non-terminal-status throw inside the `withModelFallback` attempt callback), consumed by `gen.pollinations.ai/src/middleware/track.ts:830-846` — upstream `pollinations/pollinations` main @ `0d171a842`
- **Fix branch:** `solution170-responses-error-usage-settlement` (`908addb50`, off upstream main `0d171a842`)
- **PR:** fork [#192](https://github.com/NamanSoni78/pollinationsai/pull/192) (upstream PR creation re-verified **403** with the current token's `pull_requests:read` scope — standing since round 5; re-point on request with a `pull_requests:write` token)
- **Dedup:** issue 92 (`solution91-text-error-funnel-billedusage`, fork PR #108) owns the **propagation** side — `throwTextError` re-wrapping ServiceErrors and stripping their `billedUsage` before `track.ts` reads it. That fix cannot help here: these two Responses throw sites never **attach** the usage in the first place, so there was nothing to propagate. Issue 91/95/96/99/161 are the per-site settlement family (video/xAI, fallback legs, replicate, inferenceport, fal receipts) — none touch the native Responses handler; exact-id and family grep across all 169 prior issues clean. Issue 162 (HappyWan fallback-leg rate) is a wrong-rate finding, not a missing-attach. Round 82's #21704 audit (subagents A+C) converged on registry/pricing correctness and did not enumerate the Responses error-throws.

## Root cause

The settlement middleware bills a failed request only from `error.billedUsage` on the request-ending error:

```ts
// track.ts:830-846
if (!response.ok) {
    // A failure is billed only when the provider charged for it, which the
    // handler reports on the error (an xAI video rejected after generation).
    const usage = error instanceof UpstreamError ? error.billedUsage : undefined;
    if (!usage || isImplausibleProxyUsage(...)) return notBilled(...);
    return { isBilledUsage: true, ... calculateUsageBilling({ usage, ... }) };
}
```

The native Responses handler reaches two retryable 502 throws **after** the provider's usage has been parsed and is in hand — and attaches neither it nor the raw envelope:

```ts
// responses/handler.ts (both on unpatched main)
const parsed = CreateResponseResponseSchema.safeParse(data);
if (!parsed.success) {
    throw new UpstreamError(502, {           // schema failure — data may
        message: "...invalid response or omitted usage",   // still carry a
        requestUrl: result.requestUrl,                    // valid usage
    });
}
if (parsed.data.status !== "completed" && ... !== "incomplete" && ... !== "failed") {
    throw new UpstreamError(502, {           // cancelled / queued /
        message: "...non-terminal response", // in_progress — usage is
        requestUrl: result.requestUrl,       // schema-validated here
    });
}
```

The schema explicitly permits usage on every status (the `superRefine` only *requires* it for completed/incomplete — `shared/schemas/openai.ts:591-603`), and `status: "cancelled"` is a first-class protocol state that carries the tokens processed before cancellation. `CreateResponseResponseSchema` also permits a valid `usage` object on an envelope that fails validation elsewhere (e.g. a missing `output` array).

The per-attempt telemetry rows lose the usage too: `trackJsonErrorUsage` (`track.ts:757-795`) extracts usage from `error.responseBody` — which these throws also omit — and even with the body present it validates against `CompletionUsageSchema` (chat `prompt_tokens` shape), which can never parse the Responses `input_tokens` shape. The only effective channel for this pipeline is `billedUsage`.

The Chat pipeline settles the identical case by attaching usage to its empty-response throw (`text/handler.ts:251-257`, `billedUsage: openaiUsageToUsage(result.usage)`); the Responses pipeline is the only text surface that doesn't.

## Impact

Every native-Responses request whose envelope is non-terminal or schema-invalid with provider-reported usage:

1. **User-facing underbilling when the throw ends the request** (single-candidate route, or the last fallback): the caller gets the 502, pays $0, and retries the whole request — the platform absorbs the provider spend. Azure bills input tokens on cancelled responses.
2. **Free fallback re-runs when a later candidate succeeds**: the caller pays only the successful fallback leg; the failed leg's provider spend is recorded in an attempt row with `isBilledUsage: false` **and** without the usage (telemetry undercounts platform provider cost).
3. **Observability loss**: no `responseBody` on the error, so the per-attempt Tinybird row carries no upstream body for diagnosis (every other text error path attaches one).

Production legs traversing these throws: the native-Responses routes (`/v1/responses`) for **grok-4.7** and **grok-4.7-datazone** primaries and the **`z-ai/glm-5.3:azure:fireworks`**, **`z-ai/glm-5.3-flash:azure:fireworks`**, **`moonshotai/kimi-k3:azure:fireworks`** fallback legs (all five newly served from Azure Foundry in #21704) — these stream upstream (`responsesStreamUpstream`), so a non-stream client request arrives here through `finalStreamResponse`'s terminal-event object, which carries whatever status/usage the provider's terminal event reported. The direct-JSON native legs (OpenAI direct `gpt-5.4-openai` & siblings, Alibaba DashScope `qwen3.7-plus-alibaba` & siblings, DeepInfra) hit the same throws on every non-stream request. Legacy grok-4.6 shares the shape.

## Safe reproduction (isolated, red on unpatched main)

Route-level harness mirroring the real boundary — the same Hono-app + fetch-spy pattern as the repo's own Azure-native `it.each` in `test/text/responses.test.ts` ("serves %s requests the Chat adapter cannot express on its native fallback"), driving `generateCreateResponse` for `z-ai/glm-5.3` with `truncation: "auto"` (single native candidate `FW-GLM-5.3`), upstream mocked as a terminal SSE event whose response object reports `status: "cancelled"` with `usage: { input_tokens: 12, output_tokens: 7, total_tokens: 19 }`:

```ts
app.onError((error, c) => { captured = error; return c.json({...}, 502); });   // handleError sets c.set("error", err) in production — same object
...
expect(response.status).toBe(502);
expect(captured).toBeInstanceOf(UpstreamError);
expect(error.message).toContain("non-terminal");       // passes on unpatched main
expect(error.responseBody).toContain('"cancelled"');   // RED: undefined
expect(error.billedUsage).toMatchObject({ promptTextTokens: 12, completionTextTokens: 7 });  // RED: undefined
```

Second test: terminal event whose response object omits `output` (schema-invalid) but carries valid `usage: { input_tokens: 30, output_tokens: 4, total_tokens: 34 }` → the "invalid response" 502 must still carry `billedUsage` (RED: undefined). Both verified red on unpatched `0d171a842`, green with the fix. $0 live spend (fully offline through the repo's own vitest harness).

## Fix (`solution170-responses-error-usage-settlement`)

Mirror `text/handler.ts`'s empty-response throw at both sites:

- non-terminal throw: attach `responseBody: JSON.stringify(parsed.data)` and `billedUsage: responsesUsageToUsage(parsed.data.usage)` when the parsed usage is non-null;
- schema-failure throw: attach `responseBody: JSON.stringify(data)` and recover the usage via `ResponseUsageSchema.safeParse((data as {usage?: unknown})?.usage)`, attaching `billedUsage` when it parses (a valid usage on an otherwise-unusable envelope still settles).

No behavior change for envelopes without usage (nothing to bill — `notBilled` path unchanged). `UpstreamError` already documents this exact contract: *"Usage the provider billed even though the request failed, such as an xAI video rejected after generation. Tracking charges it."* (`shared/error.ts:49-59`).

## Verification

- 2 new tests RED on unpatched `0d171a842` (both `billedUsage`/`responseBody` undefined), GREEN with the fix
- `test/text/responses.test.ts` **86/86**; `responsesAdaptedChat` + `responsesChatAdapter` + `streamUsageFraming` **85/85**; `tracking-observability` **120/120** (includes issue 92's funnel-propagation pins — composing cleanly)
- full `test/text/` directory: **36 files, 1117/1117**
- gen `tsc --noEmit`: **0 errors**
- Live-probe spend: **$0** (no production request; bounty key balance untouched)

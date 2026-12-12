# Issue 141 — Chat and responses media requests skip the request quote: the entry gate admits single-model video on the 7-day average instead of the request's own price

- **Severity:** Medium-High (billing integrity — the quote feature `3e0e5e1db` introduced in this range never reaches the chat/responses entry path; a wallet between the model's 7-day average and the request's own list price is admitted and overdrafts, and a skewed-high average over-refuses affordable requests)
- **Affected:** `gen.pollinations.ai/src/media/responses.ts:103-153` (the `mediaResponses` chain runs `generationAccess` with no `mediaRequestPrice`), `gen.pollinations.ai/src/utils/generation-access.ts:120-132` (`requireModelAttemptAccess` re-checks only `requested.includes(",")` — caller lists), `gen.pollinations.ai/src/routes/images.ts:341-351` (`mediaRequestPrice` mounted only on the native image/video routes) — upstream `pollinations/pollinations` main @ `dadff5460` (2026-11-29)
- **Fix branch:** `solution141-chat-media-request-price` (`1293f366a`, off `dadff5460`) — fork PR [#157](https://github.com/NamanSoni78/pollinationsai/pull/157)
- **Dedup:** issue 32/35/39 are the pre-quote *estimate* internals (the 7-day average's own under-reservation, fixed by the quote feature itself); issue 135 (round 47) is the quote's missed seedance-2.0 flag — a per-model gap in `quoteMediaRequest`. This issue is the missing *middleware mount* on an entry path the feature never covered; `git grep -i "chat/completions" issues/` returns no finding on the media-via-chat price gate. Round 47's W47-C audit recorded the gap; round 48 did not touch it (verified: `media/responses.ts` unchanged in `fd5c32219..dadff5460`).

## Root cause

`3e0e5e1db` ("price quote for image and video, used by the balance check") mounts `mediaRequestPrice` ahead of `generationAccess` on the native routes (`proxy.ts:231/1326/1385`, `generation-executor.ts`). The chat/responses media rewrite is a separate entry path:

```ts
await every(
    resolveModel(...), track(...),
    createMiddleware<Env>(async (ctx, proceed) => {
        const { prompt, images } = mediaPrompt(...);
        // rewrite to GET /image/<prompt>?model=... or POST /v1/images/edits
    }),
    cache, generationAccess, deduplicateGeneration,   // ← no mediaRequestPrice
)(c, async () => { throw new Error("Media generation must finish in the durable executor"); });
```

The entry `checkBalance` therefore calls `balance.requestPrice?.(model)` → **undefined** → `getEstimatedPrice` (the 7-day Tinybird `avg_cost_usd`). The durable executor does mount `mediaRequestPrice`, but its re-check (`requireModelAttemptAccess`) only runs for caller **lists** (`c.var.model.requested.includes(",")`, `generation-access.ts:124`); single-model requests — the common case — keep the entry verdict.

Concretely, `POST /v1/chat/completions {model: "google/veo-3.1-fast", messages: [...]}` (veo is chat-reachable, pinned by `media-responses.test.ts:185-197`):

| Wallet | Mocked 7-day average | Request's own quote (720p x 4 s x $0.08) | Today's gate | Correct gate |
|---|---|---|---|---|
| $0.15 | $0.10 | $0.32 | **admitted** → overdraft | 402 |
| $0.50 | $5.00 | $0.32 | **402** (over-refusal) | admitted |

## Safe reproduction (deterministic offline; $0 live)

`gen.pollinations.ai/test/media-chat-price.test.ts` (new file, full worker, `env.KV.delete("model-stats-v3")` + mocked `public_model_stats.json`):

- **Overdraft direction:** `packBalance: 0.15`, average `$0.10` → unpatched `dadff5460` returns **500** (admitted past the gate, then the unconfigured executor throws — proving the gate passed); fixed returns **402** with `$0.3200` in the message.
- **Over-refusal direction:** `packBalance: 0.50`, average `$5.00` → unpatched returns **402**; fixed is admitted (not 402).

Both assertions RED on unpatched source (stash-verified: `expected 500 to be 402` / `expected 402 not to be 402`).

## Fix (`solution141-chat-media-request-price`)

- `routes/images.ts`: split the existing middleware into `mediaRequestPrice` (unchanged wrapper) + exported `setMediaRequestPrice(c, extra)` that builds the quote from `c.req.valid("json")` merged with `resolveParams` and the caller's `extra` fields.
- `media/responses.ts`: in the rewrite middleware (which already extracts `{prompt, images}`), call `setMediaRequestPrice(ctx, images.length ? { image: images } : {})` before `proceed()` — so the entry `generationAccess` prices the request on its own options, including per-reference-image fees on the edit path (images arrive inside message content, not as body fields).
- No new import cycle: `media/responses.ts` already imports `prepareImageEditRequest` from `routes/images.ts`.

## Verification

- New test **2/2** GREEN with the fix; both directions RED on unpatched source.
- Adjacent suites unchanged: `media-responses` + `byop-markup` + `image/quote` **76/76**; `media-cache` + `media-stream-coordination` **13/13**.
- gen `tsc --noEmit` clean.
- Live probes: **$0** (offline mocked-stats tests only).

## Notes for reviewers

- Native-route behavior is byte-identical (`mediaRequestPrice` is now a two-line wrapper over the same closure).
- The executor's list re-check keeps its role: the entry now prices the primary model exactly, and each listed model is still re-priced per attempt in the durable run.
- Community models reached via chat keep the average (their definitions price from self-reported usage — deliberately not quoted), same as the native `/image/` route's community handling.

## Update (Round 140 — 2026-12-12): re-verified behaviorally CLOSED at upstream HEAD `4378408` — recommend not merging fork PR #157 as-is

The entry-gate mount gap is still visible in code at HEAD (`mediaResponses`' inner chain still mounts no `mediaRequestPrice`), but the **executor-side reservation now prices these requests at their own options**, closing both harms from the original filing. Verified by running the original filing's test (ported to HEAD as a RED→GREEN probe): `test/media-chat-price.test.ts` — 2/2 passing **on pristine HEAD**:

- Overdraft direction (pack balance $0.15, mocked 7-day average $0.10, own quote 720p×4 s = $0.32): the durable executor's `mediaRequestPrice` + wallet-hold reservation refuses with **402 citing "$0.3200"** — no overdraft.
- Over-refusal direction (average $5.00, wallet $0.50): admitted (not 402) — no over-refusal.

Residual at HEAD is a latency-window nit only (the entry gate admits before the executor reserves, bounded by the wallet-hold's atomic reservation). Verdict: **closed upstream; fork PR #157 (merged into fork/main 2026-11-29) is superseded** — merging it would double-mount pricing on an already-covered path. This session deliberately did NOT reland it (the reland branch built during verification was discarded before any push; no remote state touched).

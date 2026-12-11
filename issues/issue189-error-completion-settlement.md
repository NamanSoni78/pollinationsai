# Issue 189 — the error-completion fail-fast gate settles $0: the issue-42 throw carries no `billedUsage`, waiving the paid generation it rejects

- **Severity:** High (billing integrity — every paid `finish_reason:"error"` completion on the plain-text routes settles $0; the site preempts the `empty_response` convention one screen below it)
- **Affected:** `gen.pollinations.ai/src/text/handler.ts` (`rejectErrorCompletion` gate, ~173-196) on fork/main `6aea4793a2` (= upstream `cae538bacd` + merged solution PRs; the defect is inherited from upstream, present on pristine `origin/main` too)
- **Fix branch:** `solution189-error-completion-settlement` — fork PR [#215](https://github.com/NamanSoni78/pollinationsai/pull/215)

## Root cause

`requireChatCompletionUsage(result)` validates the provider's usage one line above the gate — the generation happened and was paid upstream. The gate then rejects the answer (correctly — issue 42: partial error bodies must not serve/cache as 200), but the throw constructs a **fresh** `UpstreamError` with `message` and `requestUrl` only:

```ts
if (rejectErrorCompletion) {
    for (const choice of result.choices ?? []) {
        if (choice?.finish_reason !== "error") continue;
        throw new UpstreamError(502, { message: ..., requestUrl: result.upstreamRequestUrl }); // no billedUsage
    }
}
```

The `empty_response` throw below it (same function, same failure class) attaches `billedUsage: openaiUsageToUsage(result.usage)` — the documented convention the settlement middleware (`track.ts` error funnel, issue 92's propagation) bills from. The gate's throw never attaches it, so:

- the final settlement row is `isBilledUsage:false` — the paid 12/5-token generation waives;
- PR #105's rescued-attempt loop likewise settles $0 for every paid error-completion attempt;
- the upstream provider charge is eaten by the platform on every such rejection (qwen OVH fleet, any provider emitting `finish_reason:"error"`).

**Dedup:** issue 42 filed and fixed the 200-as-error-completion serving (its fix branch `solution36`); issue 92 fixed the route-boundary funnel that had stripped `billedUsage` (verified present on this tree, `errors.ts:96`); issues 40/41/43/88/95 are adjacent axes (cache poisoning, /v1/messages mapping, agent steps, two-step search, attempt settlement). None of them file *this gate's own throw* — the site was introduced by issue 42's fix and never carried the usage. Round 90's 86-A lead named it; this is its delivery.

## Safe reproduction (isolated, RED on unpatched fork/main)

`gen.pollinations.ai/test/text/content-error-completions.test.ts` (real registry model `qwen/qwen3guard-gen-8b`, worker-level fetch, mocked provider wire):

- `GET /text/:prompt` with `choices[0].finish_reason:"error"`, `usage:{12,5}` → **502** (correct) and the Tinybird `generate.text` row **has no `isBilledUsage:true` entry — the paid usage never settles**. RED.
- With the fix: the row is `isBilledUsage:true` with `tokenCountPromptText:12`, `tokenCountCompletionText:5`. GREEN (4/4, plus `messages-finish-error` 5/5, gen tsc clean).

Production analog: any keyed caller of `POST /text` / `GET /text/:prompt` whose provider ends mid-generation (the exact condition issue 42 documented on the OVH qwen fleet) — charged upstream, settled $0.

## Fix

Mirror the `empty_response` convention on the gate's throw: attach `billedUsage: openaiUsageToUsage(result.usage)`. Two lines + comment; no behavior change on any success path.


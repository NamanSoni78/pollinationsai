# Issue #342: Nine Text-Fleet Sheets Drop the Cache Line Their Providers Meter — Cache Reads (and Writes) Settle $0 on Price and Ledger

- **Severity**: Medium (fleet-wide revenue + cost-ledger undercount on cache hits; per-entry leaks are small but every affected request under-bills both sides)
- **Target**: `shared/registry/text.ts`, `shared/registry/text-fallbacks.ts`
- **Base Commit**: `upstream/main` @ `0f70a86577` (defects verified at `4378408810`, untouched by `0f70a86`)
- **Fix Branch**: `solution342-text-fleet-cached-lines` (`d88996ff44`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/395 (fork `main`; upstream creation attempted first, 403-blocked — standard fallback)
- **Relationship**: the cache-line family — **not** the closed vision-input class (post-#21448 `withImageInputRate` bills image tokens at the text rate; there is **no fallback rule for `promptCachedTokens`/`promptCacheWriteTokens`**). Filed siblings cover other models: issue 52 rows 16/17 (gemma-4-31b / qwen3-coder-30b routes), issue 70 (gemma-4-26b), issue 122 (qwen3.8-a95b write), issue 62 (claude trio read ratio), issue 190 (qwen3.7-plus staleness). Corpus grep per model below: each of the nine entries is unclaimed. The structural gap (fleet gate checks route-legs ⊆ parent-legs only, never "keep every leg the family meters") is recorded in the round-146 WORKLOG as follow-up guidance.

## Root Cause

`convertUsage` bills a usage line with no rate in the effective sheet at **$0** (warned, not thrown). Nine entries dropped lines their own provider-family siblings price (line refs at `4378408`):

| Entry | Dropped leg | Sibling convention |
|---|---|---|
| `qwen/qwen3-vl-30b-a3b-instruct` primary (text.ts:5031) + `:openrouter:deepinfra` route (fallbacks:1465) | `promptCachedTokens` | DeepInfra Qwen/Kimi sheets meter cache at ~1/5 of input (kimi-k2.6:deepinfra, lingsante, muse-glimmer) |
| `qwen/qwen3-vl-235b-a22b-thinking` (text.ts:5064) | cached read **and** write | every alibaba qwen sheet carries both (read 1/5, write 1.25x input — issue 122's verified rule); Alibaba meters `cache_type:"ephemeral"` hits (`usage-headers.ts`) |
| `mistralai/mistral-large-3:aws` route (fallbacks:835) | parent's cached $0.05/M dropped by the replacement sheet | Bedrock's OpenAI-compat surface reports `cached_tokens` (in-repo fixture grok-4.6:aws prices the line) |
| `subquadratic/subq-snap-1.2` (text.ts:3856) | `promptCachedTokens` | same-day, same-gateway sibling `subq-savant-1.4` ($0.01/M) — the "new model added without its legs" archetype (`1fe3a8a0f1`) |
| `mistralai/mistral-small-3.2` primary (text.ts:1106) + `:deepinfra` route (fallbacks:885) | cached line | sibling `mistral-small-4:openrouter` prices it ($0.015 x 1.055 = 1/5 of input) |
| `openai/gpt-oss-20b:openrouter:parasail` route (fallbacks:255) | parent's cached $0.015/M dropped | Parasail (vLLM) prefix-cache hits report `cached_tokens` |
| `meta/llama-4-scout` primary (text.ts:4174) + `:deepinfra:priority` route (fallbacks:934) | `promptCachedTokens` | DeepInfra-pinned llama family meters cache (deepinfra siblings) |

## Impact

Every cache-hit token on these entries bills $0 to the caller AND records $0 on the cost/served ledger (route variants under-report `servedPrice` too). paidOnly flagships (qwen3-vl-30b, subq-snap) leak ~20% of input rate per cached token; the 235b's explicit cache writes settle $0 entirely (1.25x $0.4 = $0.50/M per write token).

## Safe Offline Reproduction (RED → GREEN, $0 live spend, bounty key unused)

Committed `enter.pollinations.ai/test/cache-read-leg-parity.unit.test.ts` (11 tests) — deterministic `calculateUsageBilling` runs against the real registry:

1. Ten rows (`servedBy`/`quotedBy` split for routes): `billing.cost.promptCachedTokens > 0` — **RED 10/10 on pristine HEAD** (each currently $0), GREEN on the branch.
2. 235b cache-write row: `billing.cost.promptCacheWriteTokens > 0` — RED, GREEN on branch.

Regressions on the branch: fleet gate `static-provider-fallbacks.test.ts` **153/153** (it caught the initial route-only llama-4-scout edit — the primary was missing the line too, now fixed); `cost-variants.unit.test.ts` 73/73; `pricing-data.unit.test.ts` 65/65 (one stale expectation that codified the missing mistral-small-3.2 line refreshed per the established convention); `aliases`/`model-query`/`cache-read-leg-parity` 674/674; gen `model-registry`/`docs`/`openapi-json` 65/65; effective-prices snapshot regenerated — the diff is **22 added lines, all `promptCached*` fields, no other drift**.

## Fix (minimal)

Add the missing lines at each provider's sibling-documented convention with comments citing the sibling sheets (+9 sheet entries, +1 stale test expectation, snapshot regen). No behavioral change to routing, fallback, or billing engine — only the missing rate lines.

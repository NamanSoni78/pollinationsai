# Issue 184 — Eleven image-input models + five fallback legs bill image tokens at $0 on vercel/openrouter/deepinfra routes: the #21759 (Kimi K3) gap, fleet-wide sweep

- **Severity:** High (revenue leak on every multimodal request: all image input tokens bill $0; a 10-screenshot request on `kimi-k3.1-pro-highspeed` (~15K image tokens at the $4/M input rate) bills $0 instead of ~$0.06)
- **Affected:** `shared/registry/text.ts` (9 fleet primaries + 2 parent quotes), `shared/registry/text-fallbacks.ts` (5 fallback legs with their own sheets) on upstream `pollinations/pollinations` main @ `e1ee75d21f`.
- **Fix branch:** `solution184-vision-input-rate-fleet` — fork PR [#210](https://github.com/NamanSoni78/pollinationsai/pull/210) (PR #208 closed as superseded by the ledger renumber: concurrent sessions consumed 181/182 for stem-hold-Xing and IPAI-3 vision-input).

## Root cause

Vercel, OpenRouter and DeepInfra report `promptImageTokens` as **their own usage dimension** — documented inside this repo itself (issue-45's `qwen4max-vercel-image-token-billing.test.ts` for Vercel, the issue-46 OpenRouter fleet, `meta/muse-glimmer-30b`'s DeepInfra sheet with `promptImageTokens: perMillion(0.3)`). Upstream #21759 (the Kimi K3 fix) closed exactly this gap on Kimi's two Azure routes. These eleven image-input models ship on the reporting providers with **no `promptImageTokens` rate at all**, so the conversion engine's fallback bills the whole image line at zero — it logs the fact on every such request: `[registry] Missing conversion rate: usageType=promptImageTokens — billing 0 for this line` (registry.ts:288-304).

| Route | file | Provider | Input rate the image line should bill |
|---|---|---|---|
| `moonshotai/kimi-k3.1-pro-highspeed` | text.ts:3125+ | vercel | $4/M |
| `stepfun/step-5-preview` | text.ts:5047+ | openrouter | $1.00/M ×1.055 |
| `nvidia/nemotron-3.5-super-vl` | text.ts:3569+ | deepinfra | $0.15/M |
| `qwen/qwen3-vl-30b-a3b-instruct` | text.ts:4955+ | deepinfra | $0.15/M |
| `xiaomi/mimo-v2.5` | text.ts:3594+ | openrouter | $0.14/M ×1.055 |
| `cohere/command-a-plus` | text.ts:985+ | openrouter | $0.30/M ×1.055 |
| `mistralai/mistral-small-3.2` | text.ts:1040+ | openrouter | $0.075/M ×1.055 |
| `thinkingmachines/inkling-2-mini` | text.ts:3396 | openrouter | $0.075/M ×1.055 |
| `thinkingmachines/inkling-2-small` | text.ts:3423 | openrouter | $0.15/M ×1.055 |
| `stepfun/step-5-preview:vercel` | text-fallbacks.ts:222+ | vercel | $1.00/M (leg's own sheet) |
| `stepfun/step-3.7-flash:vercel` | text-fallbacks.ts:240+ | vercel | $0.20/M (leg's own sheet) |
| `tencent/hy4-flash:deepinfra` | text-fallbacks.ts:867+ | deepinfra | $0.07/M (leg's own sheet) |
| `mistralai/mistral-small-3.2:deepinfra` | text-fallbacks.ts:880+ | deepinfra | $0.075/M (leg's own sheet) |
| `qwen/qwen3-vl-30b-a3b-instruct:openrouter:deepinfra` | text-fallbacks.ts:1471+ | openrouter→deepinfra | $0.15/M ×1.055 (leg's own sheet) |

The parent quotes for `stepfun/step-3.7-flash` (novita) and `tencent/hy4-flash` (fireworks) are added because the registry invariant (`expectInheritedRoute` in `static-provider-fallbacks.test.ts:362`) requires every usage type a fallback leg bills to be quoted on the parent — and the novita image-rate precedent already exists in-repo (`qwen/qwen3-vl-235b-a22b-thinking:openrouter:novita-bf16` bills image at the prompt rate).

**Deliberately excluded (not bugs):** `z-ai/glm-5.3-flashx` and `thinkingmachines/inkling-small` — their sheets carry the maintainers' documented note that the provider *tokenizes image into `promptTextTokens` and reports no separate usage*, the same convention as Azure first-party OpenAI models (image folded into the text meter, billed at the text rate). **Covered elsewhere:** the four IPAI-3 routes (ledger issue 182, `solution182-ipai3-vision-input-rate`). **Unverified meters, not filed:** direct Fireworks/Together primaries without evidence of a separate image dimension (the `hy4-flash`/`step-3.7-flash` parents above are quoted only because their fallback legs bill image).

## Safe repro (offline, unit-level)

`calculateUsageBilling` on the real registry, no network:

```ts
const billing = calculateUsageBilling({
    model: "moonshotai/kimi-k3.1-pro-highspeed",
    usage: { promptTextTokens: 0, promptImageTokens: 1_000_000, completionTextTokens: 0 },
    servedBy: TEXT_SERVICES["moonshotai/kimi-k3.1-pro-highspeed"],
    quotedBy: TEXT_SERVICES["moonshotai/kimi-k3.1-pro-highspeed"],
});
// cost.totalCost = 0   (the missing conversion rate bills the image line at zero)
//                should be 4.00  (the $4/M Vercel input rate)
```

## Fix

Add `promptImageTokens` at each route's own input-text rate — the exact convention of #21759's Kimi fix, the `meta/muse-glimmer-30b` DeepInfra sheet, and the `qwen3-vl-235b:novita` leg. 16 rate lines total across the two registry files.

## Verification (RED → GREEN)

- **RED** (pre-fix): the new 14-route `it.each` sweep in `static-provider-fallbacks.test.ts` fails on every row (`expected 0 to be close to <rate>`); the registry additionally logs the missing-conversion warning on each.
- **GREEN** (post-fix): `static-provider-fallbacks.test.ts` **161/161** (147 prior + 14 new); effective-prices snapshot regenerated with 16 new `promptImageTokens` lines (32 cost+price snapshot lines); `tsc --noEmit` clean. Live-probe spend: $0 (all verification offline against the static registry).

## Dedup

Issues 34/45/46/49/132/155/165 + upstream #21759 closed instances of this family route-by-route (gpt62-astra→issue 34, qwen4max→45, the issue-46 fleet, mistral-large3→49, mistral-large4→132, the issue-155 new-model fleet, kimi-k3→165/#21759). Every one of those named routes now carries its rate; the eleven models + five legs above had **zero mentions in the 182 prior issue files** (grep-verified) and were never covered — the just-fixed #21759 named only Kimi K3. IPAI-3 (issue 182) was filed by a concurrent session this round and is untouched here.

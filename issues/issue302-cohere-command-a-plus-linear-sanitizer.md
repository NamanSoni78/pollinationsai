# Issue #302 — O(n²) suffix re-scan in `cohereCommandAPlus.ts` `possibleTrailingControlLength()` — ~24 s CPU pin per 240 KB completion of the paid model `cohere/command-a-plus`

- **Severity:** High (per-request CPU DoS on the main gen isolate, post-payment; deterministic and repeatable within rate limits)
- **Target:** `gen.pollinations.ai/src/text/cohereCommandAPlus.ts` (`possibleTrailingControlLength`, lines ~35-53 at `4378408810`), reached via `sanitizeContent` ← `sanitizeCohereResponse` ← `generateTextPortkey.ts:181-183` for the live paid model `cohere/command-a-plus` (registered in `shared/registry/text.ts`, aliases `command-a-plus`)
- **Base Commit:** `upstream/main` `4378408810`
- **Fix Branch:** `solution302-cohere-command-a-plus-linear-sanitizer` (`afa847ca84`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/325

## Root Cause

For each suffix start index, the helper re-strips **all** leading control tokens from the front of the content — a completion of k whole control tokens (`<|END_TEXT|>` etc.) plus one trailing non-token char makes every index strip k-i tokens → ~k(k+1)/2 token strips (instrumented: 200,010,000 strips at k=20k). Through the real entry point the attack additionally needs one non-token byte before the token run (`push()`'s leading-token strip otherwise defuses it) — models emit such bytes naturally — and a trailing non-token char (partial-prefix tails return early). Command A+ natively emits these control tokens, so a degenerate repetition loop (or a prompt) produces the shape organically.

## Impact

One non-streaming ~240 KB completion (20k tokens + boundary bytes) pins the gen isolate **~24 s in pure CPU** (measured 24.4 s; prior auditor 26.6 s; quadratic scaling ratio 16.36) — *after* the OpenRouter provider call was already paid by the platform and before settlement completes → CPU-limit kills (1102-class) drop concurrent requests on the main API worker. Repeatable within rate limits.

## Safe Offline Verification ($0 live spend)

`node gen.pollinations.ai/test/text/cohereCommandAPlus-quadratic.test.mjs` (esbuild-bundles the real module; `COHERE_AUDIT_MODULE` targets a pristine copy for RED):

- **RED (pristine):** FAIL — 5k tokens → 1,493 ms; 20k → 24,413 ms; ratio 16.36 (quadratic ≈ 16); wall-clock assertion fails; exit 1.
- **GREEN (patched):** PASS — shape A 0.002 ms; shape B (20k chopped tokens) 2.8 ms; ratio 1.20; **output byte-identical across 86,643 differential cases vs the old logic** (24 named contract cases + 660 random + 85,959 exhaustive short strings, unicode included); exit 0.

## Remediation

Single right-to-left pass: a strict token-prefix tail can only start at the **last `<`** of the text (`<` occurs only at index 0 inside every control token); whole tokens are then chopped from the end with `startsWith(token, cut-len)` — at most one token can end at any position (prefix/suffix-free token set) → O(length). Caller `push()` untouched.

## Dedup

Quadratic family issues 114 (adaptedChat), 150 (news), 152 (news regex), 178 (repo grep) — other files. `cohere/command-a-plus` appears in issues 46/52/155/184 only as a pricing-table model name. No filed issue covers this file/functions.

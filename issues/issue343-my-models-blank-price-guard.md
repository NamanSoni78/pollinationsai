# Issue #343: Blank `polli my-models` Price Flags Silently Publish a $0-Priced Community Model

- **Severity**: Low–Medium (publisher monetization integrity — silent free-model registration instead of a validation error)
- **Target**: `packages/polli-cli/src/commands/my-models.ts`
- **Base Commit**: `upstream/main` @ `0f70a86577` (verified at `4378408`, unchanged by `0f70a86`)
- **Fix Branch**: `solution343-my-models-blank-price-guard` (`3051a936fa`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/396 (fork `main`; upstream creation attempted first, 403-blocked — standard fallback)
- **Relationship**: the missed sibling of upstream's **open PR #22071** (reject a blank `--budget` in `polli keys create`, fixing upstream issue #22070) — the identical pre-fix pattern in `readPriceOptions` was not covered by that PR. Same silent-zero class as the repo's own `numberOption` helper (`src/lib/number-option.ts` carries the `!value.trim()` guard this site lacks). Corpus grep (`my-models`, `readPriceOptions`, `price`, `blank`, `silent zero`) — no claim; no `solution*my-models*` branch.

## Root Cause

`readPriceOptions` (my-models.ts:112–125) validates all ten price flags (`--prompt-text-price`, `--prompt-cached-price`, `--prompt-cache-write-price`, `--prompt-audio-price`, `--prompt-image-price`, `--completion-text-price`, `--completion-reasoning-price`, `--completion-audio-price`, `--completion-image-price`, `--completion-video-price`):

```ts
const value = Number(opts[key]);
if (!Number.isFinite(value) || value < 0) { fail(...); }
```

`Number("")` and `Number(" ")` are `0`, which passes the guard — a blank price flag is sent to the API as **price 0** (a legal server-side value → a *free* model) instead of erroring.

## Impact

A publisher scripting prices from environment variables (an unset variable expands to `""`) silently registers or updates a community model at $0 — direct revenue loss and an inconsistent validation story vs. the just-fixed `--budget` case. The value flows through `modelBody` → `POST /account/my-models`, so the API accepts it as an intentional zero.

## Safe Offline Reproduction (RED → GREEN, $0 live spend, bounty key unused)

Committed suite in `packages/polli-cli/src/commands/my-models.test.ts` (mirrors the `keys.test.ts` harness):

- `it.each(["", " "])` on `my-models create --prompt-text-price <value>`: pristine HEAD **accepts the blank** and calls fetch (model registered at $0) — RED; the branch rejects with the standard exit signal and fetch is never called — GREEN.
- `-1` / `abc` control cases: rejected both before and after (unchanged).
- `0.5` positive control: still accepted, fetch called exactly once — GREEN both sides.
- File total 24/24; `tsc --noEmit` clean.

## Fix (one guard, mirrors keys.ts's landed fix)

Add the blank check before the numeric guard: `!String(opts[key]).trim() || !Number.isFinite(value) || value < 0` — identical shape to `keys.ts`'s blank `--budget` fix in upstream PR #22071, so the two sites stay consistent when that PR merges.

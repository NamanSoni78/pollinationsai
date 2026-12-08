# Issue 163 — `google/gemini-nano-banana-3` shipped without `maxReferenceImages`: the only image-input model with no reference-count gate, so the schema accepts an unbounded `image[]` (per-entry 20 MiB fetch fan-out + ~27 MiB base64 inline before one provider request — the shared-isolate OOM shape at unbounded N)

- **Severity:** High (availability of the shared gen isolate — the count-gate half of the reference-image OOM family, absent entirely on the newest model; co-tenant blast radius on every gen route)
- **Affected (upstream `pollinations/pollinations` main @ `37c6706ee`, present since `e2abcf97f` — "feat: add Nano Banana 3 (#21662)", 2026-12-08):** `shared/registry/image.ts:675-695` — the new entry declares `inputModalities: ["text", "image"]` but **no `maxReferenceImages`**; the gate in `gen.pollinations.ai/src/image/params.ts:287-297` fires only when the field is defined:

  ```ts
  if (
      definition.maxReferenceImages !== undefined &&
      data.image &&
      data.image.length > definition.maxReferenceImages
  ) { … "supports at most N reference image(s)" … }
  ```

  The `image` field itself is an unbounded `z.union([z.array(z.string()), …])` (`params.ts:110-122`), and `callGoogleGeminiImageAPI` inlines every entry (`vertexAIGeminiImageModel.ts:374-381`): `downloadUserImage(image)` (20 MiB **per-image** cap, no aggregate budget on main — the issue-67 fix is still unmerged) → `buffer.toString("base64")` (~1.33×) → one `JSON.stringify(requestBody)`.

- **Fix branch:** `solution162-nanobanana3-reference-cap` (`634e9d5a0`, off `e2abcf97f`) — fork PR [#185](https://github.com/NamanSoni78/pollinationsai/pull/185). Upstream PR creation re-verified **403 `Resource not accessible by personal access token`** (the token's `pull_requests:read` scope, standing blocker since round 5) — fork PR is the review surface.
- **Dedup:** the reference-image OOM family covers *other* mechanisms: issue 67 = missing **aggregate byte budget** on the download path (filed, fix `solution56` still unmerged — this finding is the **count** gate, orthogonal and also unmerged); issue 160 = MCP proxy body cap; issue 12 = JSON upload pre-decode OOM. Issue 89 = a **wrong** cap value (nova-2: 20 vs provider's 5) on the text path — its dedup note itself declares the "request-shape limit, distinct axis" convention this filing follows: a **new model with the gate entirely absent** is a new instance, not a duplicate. Registry-wide scan at `37c6706ee`: 92 image-input entries, **91 declare a cap; the sole violator is the new model** (the invariant is test-pinned only for the video fleet — `videoFrameValidation.test.ts:95` — and spot-checked for two image models in `params.test.ts:480-502`).

## Root cause

Every Google image sibling declares the provider's 14-image reference limit — `nano-banana-2.1` (`image.ts:717`), `gemini-3-pro-image`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image` — and the platform's own model-adding checklist (`#21662`'s sibling entries) always carried it. The new entry omitted the line, so the platform's only count defense (the schema 400) never fires for this model. Arithmetic on main: `N × 20 MiB` fetched + retained as `N × ~27 MiB` base64 inside the single request-body string — `N = 5` already exceeds the 128 MiB isolate budget before the provider call, killing every concurrent request on the shared gen worker (the exact blast-radius class issues 12/67/160 documented). The caller reaches it via `GET /image/:prompt?image=url1|…` (pipe-split) or a POST JSON array; the model is `paidOnly`, so each loop iteration costs the caller the receipt price — but the OOM is triggered during input preparation, before settlement.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/image/nanobanana3-reference-cap.test.ts` (new, 2 cases), run against unpatched main `e2abcf97f`:

1. **registry invariant** — `IMAGE_SERVICES["google/gemini-nano-banana-3"].maxReferenceImages` is `undefined` → **RED on main** ("expected undefined to be 14").
2. **schema gate** — `ImageParamsSchema.safeParse({ model: "google/gemini-nano-banana-3", image: [15 URLs] })` **succeeds on main** (no 400, no provider-call guard) — the same 15-URL parse that every capped sibling rejects before any fetch; GREEN with the fix (400, `path: ["image"]`, `at most 14 reference`).

No production request made; the memory amplification arithmetic is the same model issues 67/160 already established for this code path (`downloadUserImage` per-image 20 MiB + base64 inline + `JSON.stringify`).

## Fix

One registry line, mirroring the family convention:

```ts
maxReferenceImages: 14, // Gemini Nano Banana family provider limit.
```

The schema-level guard then rejects >14 references with the standard 400 (`"supports at most 14 reference images"`) **before any fetch** — identical contract to `nano-banana-2.1` and the rest of the Google image fleet. No behavior change for ≤14 references; no route/model wiring touched.

## Tests

`nanobanana3-reference-cap.test.ts` (the 2 cases above) — **2 RED on unpatched main, 2 GREEN on the fix branch**; full image suite **1114/1114** (53 files); `model-registry` + `static-provider-fallbacks` **172/172**; `params` + `nanobanana-e2e` 120 green; gen `tsc --noEmit` **0 errors** (enter project's 198 pre-existing `@pollinations/ui` resolution errors byte-identical on the unpatched base). Live-probe spend: **$0** (balance untouched).

# Issue 321 — Missing pre-parse `bodyLimit` on `POST /v1/images/generations`, `POST /v1/images/edits`, and `POST /3d/:prompt` (the #22064/304 family's unpatched routes)

- **Severity:** High (unauthenticated arbitrary-size body fully buffered into the 128 MB isolate before the first rejecting gate — the #22064/#304 isolate-kill class)
- **Affected (HEAD `4378408`):**
  - `gen.pollinations.ai/src/routes/proxy.ts:1307-1344` — `/v1/images/generations`: `validator("json", CreateImageRequestSchema)` (:1335) → `resolveModel` → … → `every(mediaRequestPrice, generationAccess)` (:1341) — buffers the whole JSON body before auth, **no `bodyLimit`**
  - `gen.pollinations.ai/src/routes/proxy.ts:1345-1404` — `/v1/images/edits`: `resolveModel` (:1393) parses the whole multipart **or** JSON body (`model.ts:274-300`) before `generationAccess` (:1400) — **no `bodyLimit`**; the zod multipart field caps only run after the parse
  - `gen.pollinations.ai/src/routes/proxy.ts:1200-1252` — `POST /3d/:prompt`: `validator("json", Generate3dRequestBodySchema)` (:1245) → `resolveModel` → … → `every(model3dRequestCost, generationAccess)` (:1249) — **no `bodyLimit`**
  - Queue provenance: Round 134's residual queue — "follow-up sweep of every POST chain containing `resolveModel`, `prepareGenerationRequest`, or a bare `validator('json')` with no `bodyLimit` (e.g. `/v1/images/generations` at `proxy.ts:1334-1336`)"
- **Fix branch:** `solution321-image-3d-preauth-body-limit` (`c10fa8d5`, off `origin/main` `4378408`) — fork PR [#365](https://github.com/NamanSoni78/pollinationsai/pull/365)
- **Dedup:** issue 304 fixed only the two speech routes (`audio.ts`); upstream PR #22064 capped its four named routes; issues 56/85/151/180 are other legs (multipart cap family elsewhere, MCP worker caps, x402 pilot); no sibling branch/PR covers these three routes (live `ls-remote` + ledger greps at claim time). This is the family coverage completion, in the issue-160/304 precedent style.

## Root cause

The three chains share the #22064-family defect: a body-buffering middleware runs **before** `generationAccess` can reject an anonymous caller, and no `bodyLimit` precedes it. For `/v1/images/generations` and `POST /3d/:prompt` the buffer is `validator("json", …)` (Hono's validator parses the full JSON body before schema validation, and the auth gate sits later in the chain). For `/v1/images/edits` the buffer is `resolveModel` itself: for every `multipart/form-data` POST it calls `await c.req.formData()` (and for JSON it awaits `c.req.raw.clone().json()`) to extract the `model` field (`model.ts:274-300`), storing the parsed `FormData` for the route handlers. The documented per-field caps and zod limits only run **after** the parse, so they cannot bound the buffering.

Impact: an unauthenticated request of arbitrary size is fully read into the 128 MB isolate before the first rejecting gate — exactly the class where a single ~100 MiB body deterministically killed the isolate (`error code: 1102`, 503) in the speech-route proof of the same family; here the 52 MiB differential below proves the missing gate without stressing the isolate at all.

## Safe repro (non-destructive, $0 live spend — anonymous only, no key, no generation triggered)

| Check | Result on unpatched `origin/main` (live, 2026-12-12) |
|---|---|
| Control: `POST /v1/audio/transcriptions` (capped) with 52 MiB multipart | **413 in 0.59 s** — "Transcription audio must be 50 MB or smaller." |
| `POST /v1/images/generations` with 52 MiB JSON | **400 in 1.22 s, 54.5 MB uploaded** — body fully buffered + parsed, **no 413 exists** |
| `POST /3d/a` with 52 MiB JSON | **400 in 1.18 s, 54.5 MB uploaded** — same |
| `POST /v1/images/edits` with 52 MiB multipart | **400 in 1.18 s, 54.5 MB uploaded** ("Missing required field: image" — after the full multipart parse) — same |
| Tiny-body baseline (29 B) | 401 in 0.28 s — confirms auth position relative to buffering |
| Offline ordering harness (`node --test`, real `proxy.ts` source) | pristine **RED 0/4** (no `bodyLimit` in any of the three chains); fix branch **GREEN 4/4** |

## Fix

1. `bodyLimit({ maxSize: 51 * 1024 * 1024, onError → 413 "Image request must be 50 MB or smaller." })` inserted between `describeRoute` and the first body-touching middleware in all three chains — the exact pattern of upstream PR #22064 and fork issue 304 (`HTTPException` from the already-imported `hono/http-exception`; one new import `hono/body-limit`).
2. Regression test `gen.pollinations.ai/test/image-preparse-body-limits.test.ts` (vitest, mirrors issue-304's `speech-preparse-body-limits.test.ts`): source-ordering assertions per route + the 51 MiB family-ceiling assertion.

No behavior change for requests within the documented 50 MB envelope; the /3d, images, and edits schemas, pricing, and auth logic are untouched.

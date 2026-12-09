# Issue 180 — fork/main consolidation lost counted-byte body-limit enforcement: declared-header-only gates re-open the pre-auth parse-DoS on the shared gen worker

**Severity:** HIGH (unauthenticated isolate memory exhaustion; single oversized request kills all concurrent requests on the shared gen worker)

**Defect surface:** `fork/main` only (consolidated tree). Pristine upstream `0d171a842b` has neither gate — this is a merge-campaign consolidation regression, not an upstream bug.

**Delivered by:** round 90 (session 78, task AutonomousAuditWorkflow, Job 536118). Found by the first consolidated-tree audit since round 69, subagent 86-B + main-agent RED→GREEN verification.

## Root cause

The fork's merge campaigns carried the declared-header-only `jsonBodyLimit` / `multipartBodyLimit` (`gen.pollinations.ai/src/routes/generation-handlers.ts`) from the PR #114/#122 lineage, while the counted-bytes enforcement — **fork PR #132** "enforce the body-limit gates by counted bytes, not declared headers" (commit `f1d58069b6`, stacked on the superseded `solution106-register-preauth-json-cap` branch and merged *there* on 2026-11-18) — never landed on the consolidated tree. Its merge commit is not an ancestor of fork/main HEAD (`git merge-base --is-ancestor` fails; verified).

The gates as merged key on **declared headers only**:

- `jsonBodyLimit`: requires `/\bjson\b/i` in the declared content-type **and** a declared `content-length` before its 32 MiB check fires;
- `multipartBodyLimit`: requires `multipart/form-data` in the content-type **and** a declared `content-length` before its 52 MiB check fires.

But every parse site these gates guard reads whatever body arrives **regardless of either declaration**:

| Route (all unauth-reachable; gen's `auth()` is optional and the 401/402 gate runs *after* the buffering middlewares) | First unbounded buffer |
|---|---|
| `POST /register` (pre-auth by design; `proxy.ts:757`) | `image/handler.ts:595` `c.req.json()` — **any** content-type, any framing |
| `POST /v1/audio/speech`, `/speech/with-timestamps` | `generation-cache.ts:182` `c.req.text()` / `middleware/model.ts:293` `clone().json()` |
| `POST /v1/audio/voice-changer`, `/voice-isolator` | `middleware/model.ts:279` `c.req.formData()` |
| `POST /v1/images/edits` | `routes/images.ts:305` `c.req.json()` / `model.ts:279` `formData()` |
| `POST /v1/images/generations`, `POST /3d/:prompt` | hono `validator('json')` → `c.req.json()` |

So a body declared `text/plain` (or with no content-type), or streamed without `content-length` (chunked HTTP/1.1, or `fetch()` with a `FormData` body — the *default* for streaming clients) bypassed the entire gate family and re-opened the fork issue-100/108 pre-auth parse-DoS with one header change. The merged gate's own comment justified the chunked gap via "the platform's request-body ceiling" — unsound: the platform ceiling (100–500 MB) far exceeds the 128 MB isolate. This is the same gap class PR #132's commit message called out ("closes the chunked-multipart gap solution54's declared-only gate leaves open").

## Safe offline repro (unit tests only, no production request)

Extend `gen.pollinations.ai/test/json-body-limit.test.ts` (the repo's own harness: Hono gate app + `fetchWorker` through the real worker):

1. **Gate-level RED:** `gateApp.use(jsonBodyLimit)` + parse route →
   - `text/plain` + `content-length: 33 MiB` → old tree returns 200 and the body parses (expected: 413);
   - no content-type at all + 33 MiB → same bypass;
   - no `content-length`, `ReadableStream` body of 33 MiB (`duplex: "half"`) → old tree reads the whole stream (expected: 413);
   - declared multipart 60 MiB → old tree passes (multipart gate's business — but the *chunked* multipart case below is not);
   - `new FormData()` body (no content-length by construction) with a real `c.req.formData()` parse → proves the counting wrap keeps workerd's multipart parser working.
2. **Worker-level RED (pre-auth proof):** `fetchWorker("/register", { method: "POST", headers: { "content-type": "application/json" }, body: <33 MiB valid-JSON ReadableStream>, duplex: "half" })` → **old tree returns 401** — the 33 MiB body was fully parsed by the unauthenticated handler and answered by the PLN_GPU_TOKEN check. With the fix: 413 after a bounded read.

**Measured result on unpatched fork/main `14dc4f256d`: 5 failed / 6 passed. With the fix: 11/11.**

## Fix

`solution180-counted-byte-body-limits` (off fork/main): `jsonBodyLimit` becomes a dispatcher through hono `bodyLimit` — declared lengths are checked, undeclared bodies are wrapped in a counting stream and rejected at the cap; multipart content-type takes the 52 MiB ceiling, everything else the 32 MiB one. `multipartBodyLimit` stays multipart-scoped but is enforced through the same counted `bodyLimit`. The regression-pinning test ("lets non-JSON content types through untouched" — it codified the bypass as intended behavior) is replaced by the counted-gate suite. workerd's `formData()` reads the wrapped stream fine — pinned by a real FormData parse through the gate plus the sonilo/assemblyai multipart fixtures.

Verification: json-body-limit **11/11**, multipart suites **4/4**, e2b/audio/images route suites **68/68**, **tsc 0**, biome clean.

## PR

- Fork PR **[#202](https://github.com/NamanSoni78/pollinationsai/pull/202)** (base `fork/main` — the defect exists only on the consolidated tree; nothing to file upstream).

## Companion process finding (recorded in the round-90 WORKLOG entry)

A GitHub-merge-vs-lineage sweep of all 126 merged fork PRs found **15 further PRs merged into `main` whose content is absent from fork/main** (plus 8 mirror-based PRs absent by design). Most are superseded by later re-implementations; the remaining ones are queued for content verification in the WORKLOG — the same consolidation-loss mechanism as this issue, and the reason this one slipped through.

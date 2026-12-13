# Issue 358: Unpinned Credentialed Fal-Queue Polling in the Wan 3.0 Prime Video Client — the Last Client of Issue 232/267/339's Class

- **Severity**: High (provider credential exfiltration surface: the shared platform `FAL_KEY` is sent to provider-returned URLs verbatim, with redirect-following and no per-attempt bound)
- **Target**: `gen.pollinations.ai/src/image/models/wan3FalVideoModel.ts`
- **Base Commit**: `upstream/main` @ `95915e530f` (identical on `fork/main`; the file is unpinned everywhere)
- **Fix Branch**: `solution358-wan3fal-queue-url-pinning` (`42c393a18f`, off `origin/main` @ `95915e530f`)
- **Pull Request**: https://github.com/NamanSoni78/pollinationsai/pull/419 (fork `main`; the fine-grained PAT lacks upstream PR scope — the standing fallback)
- **Relationship**: completion of the fix-scope started by **issue 232** (`replicateClient.ts`, `model3d/models/falClient.ts`, `openRouterVideoModel.ts`) and extended by **issue 267** (`klingVideoModel.ts`, `fluxMaxVideoModel.ts`) and **issue 339** (`happyWanVideoModel.ts`, `minimaxH3Model.ts`, `kreaModel.ts`) — the one fal queue client none of those affected-file lists covered. Upstream's open PR #22200 (origin-pinning + `redirect:"manual"` for three clients) is issue 232's scope going upstream and does not touch this file; sibling round 159 adjudicated that PR's own diff correctly-implemented — this filing is the class residual, not a defect of that PR.

## Root Cause

`callWan3FalAPI` submits a paid job to `https://queue.fal.run/<endpoint>` and then polls the **provider-returned** `submission.status_url` / `submission.response_url` with the server-side platform credential attached:

```ts
const authorization = { Authorization: `Key ${apiKey}` };           // FAL_KEY
...
const statusResponse = await fetchUpstream(submission.status_url, { headers: authorization, ... });   // :139
...
const resultResponse = await fetchUpstream(submission.response_url, { headers: authorization, ... }); // :161
```

The queue URLs are used verbatim (no origin check), `fetchUpstream` forwards fetch's default `redirect: "follow"` (so any 3xx the queue response produces forwards the `Authorization: Key $FAL_KEY` header to whatever host the redirect names), and no `AbortSignal` bounds any credentialed attempt. Exposure = issue 232/267/339's, exactly: a compromised or polluted queue response can aim a **credentialed request carrying the shared platform FAL_KEY** at an arbitrary host — `FAL_KEY` bills the platform's fal account, so this is a money-integrity credential at stake.

Not a duplicate: every prior wan3 ledger mention covers a different class — the poll-deadline family (issues 4/20/51/125/146/149; the no-deadline aspect of wan3 was itself recorded below-gate twice as caller-self-DoS bounded by the 15-min generation alarm) and the settlement convention (issue 162's `units × unitCost` pricing; issue 344's live-price mechanism); grep over the full issue corpus + WORKLOG re-verified at filing time. Sibling round 159's end-to-end sweep of the #22122–#22290 window adjudicated PR #22200's own diff clean — the six image-model sibling clients of the class were outside that PR's changed files, and this residual was never claimed by any round through 160.

## Safe Offline Reproduction (RED → GREEN, $0 live spend)

Through the repo's own vitest harness (`test/image/wan3FalVideoModel.test.ts`), a recording `globalThis.fetch` mock with `FAL_KEY` set via `syncImageEnv`:

- **RED on unpatched `origin/main`** (3 new cases fail, 13 pre-existing pass): a submission answering `{status_url: "https://attacker.example/fal/status", ...}` results in the attacker host **receiving the request** (with `Authorization: Key test-fal-key` recorded on it) — the request is issued before any validation; the credentialed queue fetches carry `redirect: undefined` and `signal: undefined`.
- **GREEN with the fix (16/16)**: off-origin `status_url` or `response_url` fails closed `502 "Wan 3.0 returned a queue URL outside *.fal.run"` **before any fetch is issued** — the attacker host receives zero requests; every credentialed queue fetch carries `redirect: "manual"` and a fresh `AbortSignal` (distinct object per attempt); the unauthenticated output download (`result.video.url`) keeps fetch defaults (no `Authorization`, no redirect override) — byte-identical behavior, matching the issue-232/267 boundary.
- Regression: sibling fal suites 94/94 (kling, fluxMax, happyWan, minimaxH3, krea); `tsc --noEmit` clean; `biome check` clean. Live spend **$0** (bounty key untouched; strictly offline).

## Fix

Mirror of the merged sibling fixes (same policy, same helper, so the file merges cleanly with the class's existing `fork/main` code):

1. `gen.pollinations.ai/src/image/utils/falQueueUrl.ts` — the shared `assertFalQueueUrl` guard (byte-identical to the one already on `fork/main` from PRs #287/#392): requires `https:`, no embedded credentials, and `queue.fal.run` / `*.fal.run` hostnames; otherwise fail-closed `502 ... outside *.fal.run` before any fetch.
2. `wan3FalVideoModel.ts` — pin both queue URLs right after the submission is validated (`assertFalQueueUrl(submission.status_url, "Wan 3.0")` / `(submission.response_url, ...)`); the two credentialed queue fetches get `redirect: "manual"` and a fresh `AbortSignal.timeout(30_000)` per attempt (created inside the poll loop so a stale aborted signal never poisons a retry).
3. The unauthenticated output download keeps fetch's default behavior; the submission POST URL (a compile-time constant, one of three `alibaba/wan-3.0-prime/*` endpoints) and the `api.fal.ai` pricing fetch are platform-constructed and stay out of class, matching issue 232's boundary.

## Verification

- Offline RED→GREEN: 3/16 RED on pristine `origin/main` → **16/16 green** on `solution358-wan3fal-queue-url-pinning` (`42c393a18f`).
- Sibling fal-family regression: 94/94; `tsc --noEmit` clean; `biome check` clean.
- Live-probe spend: **$0**.

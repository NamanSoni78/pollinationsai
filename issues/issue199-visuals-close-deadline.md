# Issue 199 — #21915's visuals rewrite drops #21744's close deadline and adds two unraced legs: a `browser.close()`, `launch()` or `MEDIA.upload` that never settles leaves `tools/call` unanswered with no usage receipt, pinning the shared Browser Rendering session to the CDP default (~180 s) at $0 billed

- **Severity:** High (availability + billing integrity + margin: the shared browser-session pool is pinned ~180 s per stalled call — the exact symptom the platform fixed once already in #21744 — while the usage receipt settles only post-hoc and never on a wedge, so the held browser seconds are free; the pending `git merge-tree upstream/main pr21915` conflicts on `worker.js`/`worker.test.js` will silently discard #21744's landed fix at merge time unless the deadline is hand-carried)
- **Affected (all read on upstream PR #21915's head `f244757fb1`, local mirror `pr21915-base`):**
  - `apps/mcp/visuals/worker.js:497` — `finally { await browser.close().catch(() => undefined); }` awaited bare: #21744's `CLOSE_TIMEOUT_MS = 5_000` + `within()` race (present at `upstream/main` worker.js:16/:103/:248-253) is gone in the rewrite — the PR branched from a pre-#21744 base (`dbda43c19d`-era) and the merge conflicts on the very file that carries the fix
  - `apps/mcp/visuals/worker.js:463-471` — `deps.launch(env)` has only a rejection `.catch` (503), no timeout: a hung launch never settles the call
  - `apps/mcp/visuals/worker.js:452-474` — `host()`'s `env.MEDIA.upload` likewise unraced: a hung upload never settles the call (browser already closed, so this leg is availability-only)
  - `apps/mcp/visuals/worker.js:510-527` — `reportUsage` (browser-seconds receipt, `seconds * VISUALS_BROWSER_PRICE_PER_SECOND`) settles only after `render()` returns: a wedged leg reports no usage at all
  - `apps/mcp/visuals/wrangler.jsonc` — same account-tag browser binding as scrape (`shared` Browser Rendering pool; the session a stalled call pins is the pool everyone shares)
- **Fix branch:** `solution199-visuals-close-deadline` (`1c684e16a0`, off `pr21915-base` = upstream #21915 head `f244757fb1`) — fork PR [#226](https://github.com/NamanSoni78/pollinationsai/pull/226)
- **Dedup:** issue 176 / issue 194 are the family (the deadline race on scrape's browser pipeline, fork PRs #198/#221); this is the same family on the **visuals** worker's rewrite, where the fixed regression is a landed upstream fix (#21744) being silently reverted by the PR's merge conflicts — `git merge-base --is-ancestor 07ced0d88d pr21915` is false (the PR's base predates the fix). Round 102's one-line aggregate covered this stack's workers; round 110's per-PR pass covered #21916/#21917 but #21915 was never individually adjudicated (enumeration gap this round closed). No ledger issue covers the visuals deadline legs.

## Root cause

1. #21915 rewrote `worker.js` from a base that predates #21744, keeping its own drawing race (`RENDER_TIMEOUT_MS` per job, worker.js:479-493) but dropping #21744's `within()` bound on `browser.close()` and never adding one to `deps.launch` or the `MEDIA.upload` leg in `host()`.
2. `render()`'s usage receipt settles only after every leg settles. A stalled leg therefore (a) pins the shared Browser Rendering session until the CDP protocol default (~180 s) — the platform's own #21744 comment: "the CDP protocol timeout defaults to 180 s (the Cloudflare launch() does not forward protocolTimeout)" — and (b) leaves the caller's `tools/call` unanswered with no usage headers: the held browser seconds are never reported, and a patient caller who waits out the wedge is billed nothing while the pool is exhausted (cross-tool 503s on the shared account tag).
3. Landing risk: `git merge-tree upstream/main pr21915` conflicts on `worker.js` and `worker.test.js` — a conflict resolution that takes the PR side silently deletes #21744's landed fix from the deployable tree.

## Safe repro (deterministic offline; live probes $0)

Offline probes against the repo's own `node --test` MCP-client harness (mocked browser/MEDIA — no network, no Rendering account):

1. **RED (hole proven, pristine head `f244757fb1`):** 3/3 probe failures — with `close()` (or `launch()`, or `MEDIA.upload`) mocked to a never-settling promise, `renderChart` stays pending past 15 s: **no response, no usage headers** (baseline suite 33/33 on the same harness, so the mock is faithful — the failures are the deadline holes, not harness noise).
2. **GREEN (fixed, `1c684e16a0`):** the same probes pass — close-hang settles at ~5 s (status 200, `adjustmentUnits > 0`: the browser time is billed), launch-hang answers a 503 receipt with $0 units, upload-hang answers a 502 receipt with the browser closed exactly once.

Full-suite evidence: visuals suite **36/36** (33 baseline + 3 new regression tests); `biome check` clean.

## Fix

Ports #21744's `within()` helper and `CLOSE_TIMEOUT_MS = 5_000` verbatim onto the rewritten `finally` (losing-leg rejection swallowed exactly as #21744 does, `browserMs` still measured), and extends the family bound to the two legs the rewrite left unraced: `LAUNCH_TIMEOUT_MS = 10_000` races `deps.launch` (timeout → `ToolFailure(503)` — a browser that never started costs the caller nothing, matching the existing launch-failure convention) and `HOST_TIMEOUT_MS = 10_000` races the `MEDIA.upload` leg in `host()` (timeout → `ToolFailure(502)`, matching host's existing catch). Three regression tests added to `worker.test.js` (never-closing browser still answers and bills; never-launching browser answers a 503 receipt; never-answering image store still bills the browser time), each driven by new `hangClose`/`hangLaunch`/`hangUpload` harness knobs. The receipt is always written; the session is always released to the pool.

# Issue 176 — scrape-mcp's `scrape{jsCode}` (upstream PR #21694) runs caller-supplied JavaScript via `page.evaluate()` with no deadline: an infinite loop pins a shared Browser Rendering session for the 180 s CDP default — six times the tool's own budget, billed only post-hoc

- **Severity:** Medium (availability + margin: the session pool is shared with the visuals worker; the browser seconds are settled after the response with only a positive-balance gate — the underpayment-clamp family — while the caller needed nothing but that balance)
- **Affected (upstream PR [#21694](https://github.com/pollinations/pollinations/pollinations/pull/21694), head `8b941cd22`, open as of 2026-12-10):**
  - `apps/mcp/scrape/worker.js:266-292` — `browserPage` bounds `page.goto` and `page.waitForSelector` with `ctx.timeoutMs` (the per-tool budget, default 30 s), but **`page.evaluate(jsCode)` (`:277`) and `page.content()` (`:278`) carry no timeout** and there is no `setDefaultTimeout` or overall race;
  - `apps/mcp/scrape/worker.js:694-722` — usage is measured at session close (`ctx.session.seconds()`) and reported in the `finally` — i.e. billed only after the fact;
  - the tool is documented as "run in the page before reading" — the script is model/caller-chosen (≤5,000 chars), and a `multi` of up to 10 URLs runs one session per tool call.
- **Fix branch:** `solution176-scrape-jscode-deadline` (`d313ff372`, off the `pr21694-base` mirror = the PR head) — fork PR [#198](https://github.com/NamanSoni78/pollinationsai/pull/198) (base `pr21694-base`). Upstream PR creation remains 403-blocked (token scope, standing since round 5).
- **Dedup:** issue 146 filed this exact mechanism for the **visuals** worker ("`page.evaluate()` has no Puppeteer timeout; the 30 s `RENDER_TIMEOUT_MS` never reaches the draw, the CDP protocol default of 180 s does") — and **the same PR #21694 fixed it there** (the `Promise.race` deadline in `apps/mcp/visuals/worker.js:474-492`) but the new scrape worker did not inherit it. Each new instance of the class has gotten its own issue (the campaign precedent; the sibling rounds' 164/165 renumber notes restate it). Round-84's subagent 80-A checked scrape's auth/body cap/SSRF flag but not the evaluate deadline. Exact-id grep across all 177 filed issues: zero coverage of the scrape worker.

## Root cause

A `while (true) {}` in `jsCode` hangs `evaluate` until the CDP protocol default (~180 s, per issue 146's analysis of the bundled puppeteer-core). The session stays open on the pool shared with `visuals` for up to ~3 minutes per call while `run()` settles the browser seconds only in the `finally` — the platform pays the provider-rendering bill for the pinned time with no hold up front. The PR itself demonstrates the correct pattern forty lines away in the visuals worker (deadline race → billed 504), so the omission is an inheritance gap, not a design choice.

## Safe repro (deterministic offline; live probes $0)

New case in `apps/mcp/scrape/worker.test.js` (the PR's own `createWorker` harness with a fake page whose `evaluate` never settles, `timeoutSeconds: 1`):

- **RED on the pristine PR head:** the tool call never settles — the test's own 8 s outer race fails with "the jsCode pinned the browser session past the tool budget", and the unpatched file run then wedges for a further ~60 s on the held session (24 other tests pass around it);
- **GREEN with the fix:** the call settles in ~1 s (asserted < 5 s) with the `Timeout after 1s` error, the page is closed (`closedPages === 1`), and a **504 usage receipt** is recorded (the held second is billed).

## Fix

Port the visuals worker's own deadline race: the `evaluate + content` leg races `ctx.timeoutMs`; on expiry it rejects with a billed `ToolFailure(504)` and the existing `finally` closes the page, releasing the session. `goto`/`waitForSelector` behavior unchanged; the `timeout` tool parameter (1-30 s, default 30) becomes the true whole-step budget.

## Verification

- Scrape suite: **24/24 baseline green on the PR head; +1 new test → 25/25 green with the fix** (RED demonstrated by reverting only the worker change: never-settles + wedged file run).
- No production request; browser-time billing semantics verified through the harness's usage-receipt assertions.

# Issue 146 — The Visuals MCP render deadline is not enforced on `page.evaluate()` (bounded at the 180 s CDP default instead of 30 s), and the eventual failure bills nothing

- **Severity:** Medium (shared Browser Rendering pool pinned up to 3 minutes per call for $0 to the caller, at 600 req / 10 s per key; `renderChart` is also the only Visuals tool with no pre-launch bound on its input)
- **Affected:** `apps/mcp/visuals/worker.js` — `capture()` (`page.setDefaultTimeout(RENDER_TIMEOUT_MS)` + `page.evaluate(draw, input)`) and `render()` (`seconds = ... failure.status === 422 ? browserMs / 1000 : 0`) — upstream `pollinations/pollinations` main @ `7a656f8b5` (2026-11-30); the server landed in `4135e8d22` (#20865)
- **Fix branch:** `solution146-visuals-render-deadline` (`5203f085a`, off `7a656f8b5`) — fork PR [#164](https://github.com/NamanSoni78/pollinationsai/pull/164)
- **Dedup:** no prior entry covers the Visuals server (it is one commit old). Round 52's W52-A pass (same range, concurrent session 48) judged the server "clean by construction" — measured receipts, body caps, interception, strict Mermaid — which holds for those controls, but it did not check whether the 30 s deadline actually applies to the drawing call. This entry adds the harness that shows it does not, and fixes it. Related filed classes: issue 125 (ElevenLabs fetches without deadlines), issue 115 (audio artifact downloads undeadlined), issue 140/143 (unbounded input to a shared resource).

## Root cause

`capture()` applies the render timeout the way the code reads as if it covered the whole draw:

```js
const RENDER_TIMEOUT_MS = 30_000;
...
const page = await browser.newPage();
page.setDefaultTimeout(RENDER_TIMEOUT_MS);
...
const inputError = await page.evaluate(draw, input);
```

In Puppeteer, `Page.setDefaultTimeout` is consulted only by methods that take a `timeout` option (waits, `goto`, `waitForSelector`, ...). `page.evaluate()` has no timeout option and never reads the setting (`@cloudflare/puppeteer` 2.0.1 bundles `puppeteer-core`: `api/Page.js:831` → `Frame.evaluate` → `Realm.evaluate`, no timeout reference anywhere on that path). The only bound on the CDP `Runtime.callFunctionOn` that `evaluate` issues is the connection's **protocol timeout**, `cdp/Connection.js:46` `this.#timeout = timeout ?? 180_000`, and the Cloudflare launcher (`puppeteer-cloudflare/cloudflare/PuppeteerWorkers.js` `connect()`) passes no override.

So the step that actually runs Vega-Lite compile + `toSVG()` + DOM layout, or Mermaid layout, on caller input is bounded at **180 s, not the 30 s the constant and the tool copy promise**. When the protocol timeout finally fires it surfaces as a generic `Error` ("Timeout 180000ms exceeded" / "Target closed"), which `render()` wraps as `ToolFailure(502, "Rendering failed: ...")` — and a 502 is unbilled by the existing rule:

```js
const seconds = !failure || failure.status === 422 ? browserMs / 1000 : 0;
```

`browser.close()` is likewise awaited with no deadline before `browserMs` is measured and the receipt written, so a close that never returns also loses the receipt.

Second gap: `renderChart`'s `spec` is a `z.looseObject` with no bound other than the 4 MiB body — `renderDiagram` caps `source` at 20,000 chars and `renderTable` caps 60 × 12 cells, and the `MAX_IMAGE_SIDE` / `MAX_IMAGE_AREA` check runs only **after** the browser has drawn the SVG into the DOM.

## Impact

Per call, a spec that keeps the browser busy (hundreds of thousands of `data.values` rows under `facet`, or a declared `width`/`height` in the millions) pins one Browser Rendering session for up to 180 s on the account-wide pool while legitimate callers queue or get `503 Renderer unavailable`; the caller pays **$0** when the timeout lands, and the `/mcp/visuals` gate is `requireAccountFunds(0)` (any positive balance) under the 600 req / 10 s per-key edge limit. Honest traffic pays $0.000025 per browser-second; an abusive render is free and 6× longer than the documented deadline. The direct Cloudflare cost is small ($0.00125 per 180 s call) — the harm is availability of the shared renderer and the gap between the stated and actual deadline, not the dollar amount.

## Safe reproduction (deterministic offline; $0 live)

`apps/mcp/visuals/worker.test.js`, fake browser via `createWorker(deps)`:

```js
// page.evaluate never resolves; renderTimeoutMs: 40 shortens the deadline.
test("a drawing that exceeds the render deadline is cut off at the deadline and billed", { timeout: 3_000 }, ...)
// renderChart with spec.width: 100_000
test("a chart that declares a side past the image cap is refused before a browser starts", ...)
```

- **Unpatched `7a656f8b5`:** the deadline test **hangs to its 3 s timeout** (`page.evaluate` is awaited with no race; nothing cuts it off); the side test is **not refused** — `result.isError` is undefined and `calls.launches === 1`.
- **Fixed:** deadline test returns `isError` with `Rendering took longer than 0.04 seconds...`, receipt status `422`, `adjustmentUnits > 0`, `cost > 0`, browser closed, nothing uploaded; side test returns `422` naming the side and the 2000 px cap with `launches === 0`.

## Fix (`solution146-visuals-render-deadline`)

```js
// Race a promise against a deadline; the loser's rejection is pre-made.
async function within(promise, ms, timedOut) {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(timedOut), ms);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// in capture(): the drawing call is raced against the render deadline and a
// timeout is a 422 (the caller's input failed to draw in time) — billed.
const inputError = await within(page.evaluate(draw, input), timeoutMs,
    new ToolFailure(422, `Rendering took longer than ${timeoutMs / 1000} seconds. Simplify the spec (fewer rows, facets or marks) and try again.`));

// in render(): browser.close() is bounded so the receipt is always written.
await within(browser.close().catch(() => undefined), CLOSE_TIMEOUT_MS, new Error("browser.close() timed out")).catch(() => undefined);

// in the renderChart handler: a declared width/height over MAX_IMAGE_SIDE is
// refused before a browser starts ("container" and step sizes are left to the
// drawn-size check).
```

`deps.renderTimeoutMs` is a test-only override; production keeps `RENDER_TIMEOUT_MS = 30_000`. `CLOSE_TIMEOUT_MS = 5_000`.

## Verification

- RED on unpatched main: **2 failed** (one by test timeout, one `isError` assertion) / 9 passed. GREEN with the fix: `worker.test.js` **11/11** in 0.4 s (no hanging draw).
- `node --check` clean; `wrangler deploy --dry-run` bundles (8.4 MB, `MEDIA` + `BROWSER` bindings).
- Live probes: **$0**.
- Upstream PR creation: **403** (standing, fork-scoped token) — fork PR #164 is the review surface.

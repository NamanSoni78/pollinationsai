# Issue 310: Unbilled Browser Rendering Compute via Null or Zero-Dimension `boundingBox()` in Visuals MCP

- **Severity:** High (Billing Bypass & Shared Browser Rendering Pool Exhaustion)
- **Base Commit:** `pollinations/pollinations@437840881`
- **Affected Files:** `apps/mcp/visuals/worker.js` (`drawAndCapture`, `render`, `drawDiagram`)
- **Fix Branch:** `solution310-visuals-mcp-empty-boundingbox-billing` (`b252bfe7b`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/352

## Root Cause
In `apps/mcp/visuals/worker.js:187-206`, `drawAndCapture()` destructures `await element.boundingBox()` without verifying that the box is non-null or has finite positive dimensions. When caller-controlled input renders `#out` hidden or zero-area (e.g., via Mermaid `themeCSS` directives or an empty visual), `drawAndCapture()` throws a plain `TypeError` or Puppeteer `Error` rather than `ToolFailure(422)`.

In `render()` (`apps/mcp/visuals/worker.js:256-271`), any non-`ToolFailure` exception is reclassified as HTTP `502` with `seconds = 0` and `cost = 0`, allowing callers to consume shared Cloudflare Browser Rendering compute without being billed.

## Offline Verification (Isolated Unit Tests, `$0` Live Spend)
Verified via `apps/mcp/visuals/worker.test.js` using the offline `createHarness` / `connect` test suite (no live endpoints contacted):
- **Before fix (RED):** Both `box: null` and `box: { width: 0, height: 0 }` failed with `502`, `seconds: 0`, `cost: 0`.
- **After fix (GREEN):** Both return `422` (`no visible area`), bill elapsed browser time (`seconds > 0`, `cost > 0`), upload nothing (`uploads.length === 0`), and close the browser (`closed === 1`). All `12/12` tests pass.

## Fix Summary
- Validate `element` and `boundingBox()` (`box !== null`, finite `width > 0`, `height > 0`) in `drawAndCapture()`, throwing `ToolFailure(422, ...)`.
- Lock `"themeCSS"` in Mermaid's `secure` array in `drawDiagram()` as defense-in-depth.
- Added two offline regression tests in `apps/mcp/visuals/worker.test.js`.

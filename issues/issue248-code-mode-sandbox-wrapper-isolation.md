# Issue 248 — `apps/mcp/code-mode`: Unbalanced-Brace Sandbox Wrapper Escape Bypassing In-Sandbox Result and Error Caps

- **Severity:** Medium–High (in-sandbox cap bypass allowing unbounded structured-clone payloads/errors to cross Workers RPC into the 128 MiB host isolate)
- **Affected Files:** `apps/mcp/code-mode/worker.js`, `apps/mcp/code-mode/sandbox.js`
- **Fix Branch:** `solution248-code-mode-sandbox-wrapper-isolation` (`915ed81`)
- **Fork PR:** https://github.com/NamanSoni78/pollinationsai/pull/292

## Root Cause
`boundedCode(code)` interpolated untrusted `normalizeCode(code)` directly into an `async () => { ... try { const run = ${normalizeCode(code)}; ... } catch (error) { ... } }` template passed to `DynamicWorkerExecutor.execute()`. When `code` contains unbalanced braces (e.g., `async () => 1; }; return 'a'.repeat(100_000); {`), `@cloudflare/codemode`'s `normalizeCode()` catches the Acorn parse failure and falls back to wrapping the raw source (`async () => {\n${source}\n}`), which breaks out of `boundedCode`'s `try/catch` wrapper. This bypassed the in-sandbox `MAX_RESULT_CHARS` (`32_768`) serialization and error-slicing caps so oversized values or `Error` messages were structured-cloned across the RPC boundary into the host Worker before host-side checks ran.

## Defensive Fix
- Extracted `BOUNDED_RUNNER`, `userModule()`, `cutAtCharacterBoundary()`, and `MAX_RESULT_CHARS` into `apps/mcp/code-mode/sandbox.js`.
- Passed `BOUNDED_RUNNER` as a fixed trusted entrypoint to `DynamicWorkerExecutor.execute()` (never interpolating user code into `executor.js`) and placed `userModule(normalizeCode(code))` in a separate `"user.js"` ES module via `DynamicWorkerExecutor`'s `modules` option.
- Loaded `"./user.js"` via `await import("./user.js")` inside `BOUNDED_RUNNER`'s `try/catch` block (exposing `pollinations` on `globalThis`), so unbalanced braces fail ES module compilation inside `"./user.js"` and top-level throws are caught and sliced inside the sandbox before crossing RPC.
- Updated the unbalanced-brace test in `apps/mcp/code-mode/worker.test.js` and added isolated offline unit tests in `apps/mcp/code-mode/sandbox-isolation.test.js`.

## Offline Verification
- `node --test apps/mcp/code-mode/sandbox-isolation.test.js`: **4/4 passing** (zero live requests; `$0` spend), verifying valid scripts (trailing semicolons, comments, `pollinations` connector), unbalanced-brace containment inside `"./user.js"`, top-level oversized error slicing inside the sandbox (`<= 32_768` chars), and surrogate-pair safe truncation.
- `esbuild` bundle check on `apps/mcp/code-mode/worker.js`: clean (`5.6kb`).

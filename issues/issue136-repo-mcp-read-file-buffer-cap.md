# Issue 136 — Repo MCP `read_file` buffers the entire upstream file before its 512 KiB check, with no fetch deadline

- **Severity:** Medium (availability of the free shared `pollinations-repo-mcp` worker + GitHub egress amplification; authenticated but free — `read_file` has `priceMultiplier: 0` and no per-account limiter)
- **Affected:** `apps/repo-mcp/worker.js:62-72` (pre-fix `readFile`: `response.text()` then the size check), `gen.pollinations.ai/src/routes/mcp.ts:258-266` (the repo limiter covers only `search_code`), `shared/registry/mcp.ts:348-360` (`read_file` unit cost 0), `gen.pollinations.ai/wrangler.toml:222-224` (edge limit 600 / 10 s per key) — upstream `pollinations/pollinations` main @ `fd5c32219` (2026-11-29)
- **Fix branch:** `solution136-repo-mcp-read-file-buffer-cap` (`8e830ddf3`, off `fd5c32219`) — fork PR [#152](https://github.com/NamanSoni78/pollinationsai/pull/152)
- **Dedup:** issues 85/94 are *inbound JSON-RPC request-body* caps on the standalone MCP workers and the gen gateway; issues 106/107 are media-worker and community-asset *response* bodies; issue 102 is the news image key in a URL. No filed issue covers repo-mcp's outbound `read_file` fetch: `git grep -i "repo-mcp\|read_file"` over `issues/*.md` and `filtered_issues/*.md` returns no matches.

## Root cause

`readFile` downloads a caller-chosen tracked file from `raw.githubusercontent.com` and buffers it completely before applying the cap:

```js
const response = await fetch(url);          // no deadline
...
const text = await response.text();         // whole file in memory
if (text.length > MAX_FILE_BYTES)           // 512 KiB, checked afterwards
    throw new Error(`${path} is larger than 512 KiB.`);
```

Three controls are missing at once:

1. **Order** — the size check runs after `response.text()`, so an oversized file is fully transferred and buffered before it is rejected. The repo tracks files far above the cap: `apps/polli/assets/vendor/mermaid.min.js` is 3,572,661 bytes and `apps/polli/assets/fonts/NotoSans-Italic-VF.ttf` is 2,322,640 bytes (`git ls-tree -r -l HEAD`).
2. **Deadline** — no `AbortSignal`; a slow upstream body holds the Worker for the request's lifetime.
3. **Per-account limit** — Gen's repo limiter is gated on `tool === "search_code"` (`mcp.ts:259`), while `read_file` is free (`registry/mcp.ts:360`, `toolCallCosts.read_file = 0`) and falls through to `price !== 0` → no `requireAccountFunds`, no `limit(...)`. The only ceiling is the generic edge limiter (600 / 10 s per key).

Impact: ~60 calls/s per key × 3.5 MB per call ≈ **200 MB/s** of string buffering in the single shared repo-mcp isolate, plus the same volume of GitHub egress. The Worker builds its MCP handler per request (`createMcpHandler` inside `fetch`, `worker.js:177-186`), so concurrent large reads compete for the same 128 MB isolate and can OOM unrelated Repo MCP traffic.

## Safe reproduction (deterministic offline; $0 live)

`apps/repo-mcp/worker.test.js` (new test): mock `globalThis.fetch` with a 4 MiB `ReadableStream` in 64 KiB chunks, call `read_file {path:"big.js"}`, and count `pull` calls.

- **Unpatched `fd5c32219`:** `readFile` awaits `response.text()` → **65 chunks pulled**, 4 MiB buffered, then the 512 KiB error. Assertion `pulled <= 10` fails (`pulled 65 64 KiB chunks`).
- **Fixed:** the reader cancels at the cap → **<= 10 chunks**, error returned.

Optional non-destructive live check (free, no billing): `POST https://gen.pollinations.ai/mcp/repo` with the test key and `{"method":"tools/call","params":{"name":"read_file","arguments":{"path":"apps/polli/assets/vendor/mermaid.min.js"}}}` — the "larger than 512 KiB" tool error is returned only after the full 3.5 MB transfer on unpatched code.

## Fix (`solution136-repo-mcp-read-file-buffer-cap`)

- `readTextWithin(response, maxBytes)`: checks a declared `Content-Length` above the cap before reading; otherwise reads the stream and cancels the reader as soon as the byte cap is crossed; returns `null` for an oversized body so `readFile` can report the path without having buffered it.
- `readFile` fetches with `{ signal: AbortSignal.timeout(10_000) }`.
- `read_file` stays free and unlimited per account (the existing contract is pinned by `mcp-proxy.test.ts`); the byte cap is what bounds memory.

## Verification

- RED on unpatched main: **2 failed / 9 passed** (`worker.test.js`: the new cap test pulls 65 chunks; the existing range test also fails on the new `AbortSignal` argument).
- GREEN with the fix: **11/11**.
- Live probes: **$0** (mocked fetch only).

## Notes for reviewers

- The cap is enforced on bytes (`value.byteLength`), not `text.length`, so multi-byte UTF-8 cannot overshoot the limit.
- A per-account limiter for `read_file` would be a policy change (the current test explicitly says "leaves file reads unlimited"); the streaming cap removes the memory amplifier without changing that contract.

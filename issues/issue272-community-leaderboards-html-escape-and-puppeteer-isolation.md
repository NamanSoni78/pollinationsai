# Issue #272: Community Leaderboards HTML/CSS Injection (Headless Chrome SSRF), Discord Markdown Breakout, and Redirect Hardening (`operations/monitoring/community-leaderboards`)

- **Severity:** Medium–High
- **Targets:**
  - `operations/monitoring/community-leaderboards/board.js`
  - `operations/monitoring/community-leaderboards/post.mjs`
- **Base Commit:** `upstream/main` @ `4378408`
- **Fix Branch:** `solution272-community-leaderboards-html-escape-and-puppeteer-isolation` (`f8e9223`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/307

## Root Cause

1. **Unescaped HTML interpolation in headless Chrome (`--no-sandbox`) rendering (`board.js` / `post.mjs`):**
   - `buildHtml()` interpolated community model owner/model names, speed values, and `date` raw into HTML rendered via Puppeteer (`--no-sandbox` on GitHub Actions runners). Even with `setJavaScriptEnabled(false)`, unescaped `<img src=...>`, `<link>`, or `<style>` payloads in a model name cause headless Chrome to issue outbound HTTP/SSRF requests during `page.setContent(html)`.
   - `pct` bar widths were not clamped/checked for finite bounds.
2. **Discord markdown inline-code breakout (`board.js`):**
   - `buildDiscordMarkdown()` interpolated owner/model names directly inside `` `...` `` spans without stripping backticks or newlines, allowing crafted model names to break out of inline code and inject links or mentions into `#dev-community-models`.
3. **Missing Puppeteer request isolation and fetch redirect pinning (`post.mjs`):**
   - `screenshot()` did not intercept/block non-local network requests and did not close `page` in a `finally` block.
   - `rows()`, `listed()`, and `post()` omitted `redirect: "error"` on `TINYBIRD_TOKEN` and `COMMUNITY_WEBHOOK_URL` fetches, and `post()` read unbounded error text.

## Safe Offline Verification

- Ran `node --test operations/monitoring/community-leaderboards/board.test.js`: **4/4 passed** (`$0` live spend), including a regression test verifying HTML/SVG/CSS payloads are escaped and backticks/newlines cannot break out of Discord inline-code blocks.
- Checked `operations/monitoring/community-leaderboards/post.mjs` syntax via `node --check`.

## Fix Summary

- Added `escapeHtml()`, `sanitizeInlineCode()`, and `clampPct()` in `board.js` across all dynamic HTML and Discord markdown interpolations.
- Enabled `page.setRequestInterception(true)` in `post.mjs` `screenshot()` to abort all non-`about:blank`/`data:` requests, closed `page` in `finally`, added `redirect: "error"` to all fetches, and capped Discord error text reads to 500 characters.

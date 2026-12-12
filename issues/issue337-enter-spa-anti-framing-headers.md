# Issue #337: Dashboard SPA Served Without Anti-Framing or Content-Hardening Headers — OAuth Consent Screens Are Clickjackable

- **Severity:** Medium (clickjacking of the `/authorize` OAuth consent screen can trick a signed-in user into granting an attacker's app a spend-capable API key on their account; plus removal of defense-in-depth for every sink-level audit that assumes headers exist)
- **Affected:** `enter.pollinations.ai/frontend/public/_headers` (only `X-Robots-Tag: noindex` rules), served via Vite `publicDir: "public"` → `dist/client` = the Workers `[assets] directory = "dist/client"` binding (`enter.pollinations.ai/wrangler.toml`); `frontend/vite.config.ts` (no headers config), `frontend/index.html` (no CSP meta tag) — no framebusting JS exists anywhere in the SPA
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution330-enter-spa-security-headers` (`681d0072c8`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/385
- **Dedup:** the internal observability dashboard already enforces `frame-ancestors 'self'` (`operations/dashboards/observability/src/app.ts`, asserted in `enter.pollinations.ai/test/dashboard-session.test.ts:220-222`), but no prior issue covers the **public SPA's** missing headers — corpus grep for `frame-ancestors|X-Frame-Options|clickjack` over all 375 issue MDs returns nothing for the enter frontend. Issue 269 is the `javascript:`-scheme href family (markdown link sanitization), unrelated to framing. Index note: sibling sessions concurrently claimed `solution330-prompt-agent-mcp-redirect-origin-and-timeouts` (issue 330), `solution334-track-referer-redaction-and-caps` and `solution335-events-ingest-deadline-and-error-caps` (docs pending at filing time); this report files as **issue 337** while its fix branch keeps the `solution330-*` name.

## Root Cause

The dashboard SPA hosts the OAuth consent screens (`/authorize`, `/grant`), sign-in, and the signed-in account/billing pages (`/keys`, `/top-up`, `/pollen`, …). Its only response-hardening is 15 path-scoped `X-Robots-Tag: noindex` rules in `public/_headers`. None of the five standard protective headers is configured anywhere the assets are served (`_headers`, `vite.config.ts`, `index.html`, `wrangler.toml`):

- no `X-Frame-Options` / CSP `frame-ancestors` → any origin can embed the pages in an iframe (and there is no framebusting JS — verified by sweep);
- no `X-Content-Type-Options: nosniff`, no `Referrer-Policy`, no `Strict-Transport-Security`.

## Impact

1. **Clickjacking the OAuth consent screen:** a victim with an active enter session visits an attacker page that iframes `https://enter.pollinations.ai/authorize?...` (the attacker's own app's authorization request) under an overlay; a click anywhere on the visible page lands on the hidden "Allow" button → the attacker's app receives a minted API key authorized against the victim's account/wallet. The same applies to state-changing dashboard pages (`/keys` rotate/delete, `/top-up` purchase flows).
2. **No XSS blast-radius mitigation:** with no CSP at all, any future single sink guard failure (e.g. the issue-269 href family) becomes full-account compromise rather than a contained bug.

## Safe Repro (deterministic offline; $0 live spend)

New unit test `enter.pollinations.ai/test/frontend-security-headers.unit.test.ts` (node unit project, parses `frontend/public/_headers` exactly as Cloudflare does):

- **RED on pristine `437840881`:** no `/*` rule exists — the anti-framing assertion (`X-Frame-Options: DENY` + `frame-ancestors 'none'`) and the content-hardening assertion (nosniff / Referrer-Policy / HSTS) both fail.
- **GREEN with the fix:** all five headers present on `/*`; all 15 existing `X-Robots-Tag: noindex` rules preserved verbatim (third test).

## Fix

Add one `/*` rule to `_headers`:

```
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Strict-Transport-Security: max-age=31536000; includeSubDomains
Content-Security-Policy: frame-ancestors 'none'
```

The CSP is deliberately limited to the `frame-ancestors` directive only — no resource-loading restrictions, so zero functional risk (all SPA fonts/scripts are same-origin; the only external fetches are the `raw.githubusercontent.com` news index and `github.com` avatars, neither of which `frame-ancestors` affects). Later hardening may extend CSP with `script-src 'self'` + a hash for the inline color-mode bootstrap, but that requires build-output verification and was intentionally not bundled into this minimal patch.

## Tests

- New `test/frontend-security-headers.unit.test.ts`: **3/3 green** on the fix branch (2 RED on pristine main + 1 preservation control).
- Full enter `unit` project: 772 tests pass; the 24 suite-level import failures (`@pollinations/ui` not built in this environment) are the pre-existing baseline — identical count on pristine main with and without this change.

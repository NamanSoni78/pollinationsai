# Issue 269 — News banner link extraction: `javascript:`-URI XSS on the auth origin (`itemLink` bypasses react-markdown's URL sanitizer)

- **Severity:** Medium–High (stored/reflected XSS on `enter.pollinations.ai` — the session-bearing dashboard/auth origin — via a single victim click)
- **Affected:** `enter.pollinations.ai/frontend/src/components/news-faq/news-index.ts` (`itemLink`, lines 69–83 unpatched; `safeLinkHref` added by fix), consumed by `news-banner.tsx:252–279` (`Updates` section → `<InlineLink href={link.href}>`)
- **Base:** upstream `pollinations/pollinations` main @ `4378408810` (2026-12-12)
- **Fix branch:** `solution269-news-link-javascript-uri-xss` (`8028864`) — fork PR [#289](https://github.com/NamanSoni78/pollinationsai/pull/289)

## Root cause

The daily-news banner renders each item in two halves: the Markdown body goes through `<Markdown>` (react-markdown 10.1, whose `defaultUrlTransform` strips `javascript:` and other dangerous schemes), but the item's *link* is extracted separately by `itemLink()` using a raw regex and handed straight to `<InlineLink href>`:

```ts
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/;
...
link: { label: ..., href: match[2] },   // ← no scheme validation
```

`InlineLink` / `isExternalHref` (packages/ui `lib/link.ts`) only decide `target=_blank`; a non-http href is rendered as-is, and React does not block `javascript:` hrefs. So the regex-extracted href bypasses the sanitizer that protects the rest of the same string.

**Attacker path:** the news pipeline builds `news/index.json` from merged PR titles/summaries (community quest contributors control that text). A merged PR title containing `[Docs](javascript:throw/onerror=alert/+document.cookie)` renders a clickable "Docs" link on `enter.pollinations.ai/news` — and `/sign-in` (`_dashboard.sign-in.tsx:59` renders `<NewsFaq />` behind the sign-in dialog). One victim click executes JS on the enter origin.

## Safe repro (non-destructive)

Isolated unit test on the *verbatim* unpatched function (no page render, no deployment):

```js
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/;
function itemLink(text) {
  const match = text.match(LINK);
  if (!match) return { text };
  const label = match[1].replace(/^the /i, "");
  return { text: text.replace(CLOSING_LINK, "$1").replace(LINK, "$1").trim(),
           link: { label: label[0].toUpperCase() + label.slice(1), href: match[2] } };
}
itemLink("New SDK [Docs](javascript:throw/onerror=alert/+document.cookie) shipped.").link.href
// → "javascript:throw/onerror=alert/+document.cookie"   ← flows into <InlineLink href>
```

## Fix

`safeLinkHref(href)`: only `http(s)` absolute and same-origin relative (`/…`, not `//…`) hrefs survive; anything else (`javascript:`, `data:`, `vbscript:`, protocol-relative `//evil.com`) returns the item as plain text with the link dropped.

## Verification

- `__tests__/itemLink.test.ts` (in-repo, ships with the branch): 6/6 green on the patched branch.
- RED on unpatched: `javascript:` and `data:/vbscript://evil` cases fail against the verbatim unpatched function (isolated harness, `/tmp/t263/run.mjs` pattern reproduced in the test file comments); `https` + relative `/keys` pass-through asserted both sides (no behavior regression for legitimate links).
- Offline only; $0 live spend; bounty key unused.

## Index accounting

Consumed **269** (no sibling branch touched; live `ls-remote` re-checked before push). Sibling branches 260–268 untouched.

## Update (Round 140 — 2026-12-12): XSS still live at HEAD `4378408`; fix branch is merge-ready as-is

Re-verified live-code by round 137-D: the `javascript:` href path (`enter.pollinations.ai/frontend/src/components/news-faq/news-index.ts:80` regex-extracted href with no scheme check → `InlineLink` renders non-http hrefs as-is on the session-bearing enter origin, fed from PR-derived news JSON) is still present at HEAD. `solution269-news-link-javascript-uri-xss` **still merges cleanly** at HEAD `4378408` (verified via `git merge-tree --write-tree` dry-run — zero conflicts). No reland needed: PR [#289](https://github.com/NamanSoni78/pollinationsai/pull/289) is merge-ready; the remaining action is upstream adoption, not new code.

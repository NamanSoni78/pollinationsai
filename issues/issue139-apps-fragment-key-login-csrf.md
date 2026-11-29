# Issue 139 — `#api_key=` consent fragment is unbound in three first-party apps (login CSRF / forced credential binding)

- **Severity:** Medium (a crafted link silently signs the visitor into the attacker's account; the visitor's uploads and generated content are then stored and published under the attacker's key)
- **Affected:** `apps/virtual-makeup/src/App.jsx:66-94`, `apps/product-packaging-designer/src/App.tsx:146-174`, `apps/ai-dungeon-master/src/hooks/useAuth.ts:29-57` — upstream `pollinations/pollinations` main @ `fd5c32219` (2026-11-29)
- **Fix branch:** `solution139-apps-fragment-key-state-binding` (`9eae03d`, off `fd5c32219`) — fork PR [#155](https://github.com/NamanSoni78/pollinationsai/pull/155)
- **Dedup:** no filed issue covers `virtual-makeup`, `product-packaging-designer` or the `#api_key` fragment; `git grep -l "api_key" issues/` only matches issue 79 (an `api_key` SQL JOIN) and issue 19 (CI secret env), both unrelated. The server-side PKCE code flow (issue-free) is an *additional* issuance path; these apps still use the legacy fragment flow by design (`enter.pollinations.ai/src/routes/oauth.ts:85-86`).

## Root cause

The consent page returns the API key in the URL fragment and — when the app sends a `state` — echoes it back (`enter.pollinations.ai/frontend/src/components/auth/authorize.tsx:431-434`, `:463-466`). Three apps read the fragment but never send or check a state:

```jsx
// apps/virtual-makeup/src/App.jsx
const fragmentParams = new URLSearchParams(window.location.hash.slice(1));
const keyFromUrl = fragmentParams.get("api_key");
if (keyFromUrl) {
    sessionStorage.setItem("pollinations_api_key", keyFromUrl);
    setApiKey(keyFromUrl);
    ...
}
```

```jsx
const handleAuthenticate = () => {
    const params = new URLSearchParams({
        redirect_url: window.location.href,
        app_key: APP_KEY,
    });                                   // no state
    window.location.href = `${POLLINATIONS_AUTH_URL}?${params}`;
};
```

The identical pattern is in `apps/product-packaging-designer/src/App.tsx:146-174` and `apps/ai-dungeon-master/src/hooks/useAuth.ts` (which additionally validates only the `sk_` prefix).

## Impact

Anyone can craft:

```
https://virtual-makeup.app/#api_key=sk_attacker
```

The victim's tab accepts the fragment, shows "Authenticated", persists the attacker's key in `sessionStorage` and sends it as `Authorization: Bearer` on every later request. Consequences per app:

- **virtual-makeup** — the victim's source photo and the rendered result are uploaded to `media.pollinations.ai` with `tags=virtual-makeup`; the media contract publishes tagged uploads to a public gallery (`media.pollinations.ai/src/index.ts:891-897`), so the victim's face photo lands under the attacker's account and in a public listing.
- **product-packaging-designer** — the victim's uploads are likewise attributed to the attacker.
- **ai-dungeon-master** — the victim's story is saved under the attacker's key, and the victim's generations are billed to the attacker (or fail when the attacker's budget is exhausted).

This is the OWASP "Authentication Impersonation / Login CSRF" class: the attacker does not need the victim's credentials, only a click. The consent page's `state` support already exists, so the apps are simply not using it.

## Safe reproduction (deterministic offline; $0 live)

New `apps/*/test/authFragment.test.*` (5 cases per app, 15 total) run against the extracted helper:

```ts
const store = memoryStore();
beginAuthState(store);                                  // the tab leaves for /authorize
consumeFragmentKey("#api_key=sk_attacker&state=forged", store);  // -> null
consumeFragmentKey("#api_key=sk_attacker", store);               // -> null
```

- **Unpatched behaviour** (the original inline code, exercised by the same inputs): `#api_key=sk_attacker` is accepted and stored.
- **Fixed:** both are refused; a fragment carrying the state this tab started is accepted once, and a replay is refused because the state is consumed.

Non-destructive live check (no billing): open `https://<app>/#api_key=sk_anything` — unpatched, the app shows "Authenticated" and uses that key for the next upload; patched, it stays signed out.

## Fix (`solution139-apps-fragment-key-state-binding`)

A small per-app helper (`src/authFragment.*`) plus three call-site changes:

```ts
export function beginAuthState(store = sessionStorage) {
    const state = crypto.randomUUID();
    store.setItem(AUTH_STATE_STORAGE_KEY, state);
    return state;
}

export function consumeFragmentKey(hash, store = sessionStorage) {
    const params = new URLSearchParams(hash.replace(/^#/, ""));
    const key = params.get("api_key");
    const state = params.get("state");
    const expected = store.getItem(AUTH_STATE_STORAGE_KEY);
    store.removeItem(AUTH_STATE_STORAGE_KEY);
    if (!key || !state || !expected || state !== expected) return null;
    return key;
}
```

- `handleAuthenticate` adds `state: beginAuthState()` to the authorize URL.
- The mount effect calls `consumeFragmentKey(window.location.hash)`; a bare `#api_key=` link has no pending state and is ignored.
- The state is consumed on first read, so a captured fragment cannot be replayed.
- sessionStorage is per-tab: the consent redirect returns to the same tab, so the legitimate round-trip still works; an attacker's link opens a different tab with no state.

## Verification

- `node --test` in each app: **15/15** (5 per app) — accepts the matching state, refuses no state / forged state / no pending round-trip, consumes on use.
- `npx tsc --noEmit -p tsconfig.app.json` (product-packaging-designer): clean.
- `npx tsc -b` (ai-dungeon-master): clean.
- `npx vite build` (virtual-makeup): clean.
- Live probes: **$0**.

## Notes for reviewers

- The legacy fragment flow itself is unchanged for other clients (`oauth.ts:85-86` documents it as untouched); only these three apps stop trusting an unbound fragment.
- The proper long-term fix is to migrate these apps to the PKCE code flow the server already offers (`POST /code` + `POST /token`); the state binding is the minimal, deployable step that closes the login-CSRF window now.
- `ai-dungeon-master` keeps its `sk_` prefix check; the state check is additive.

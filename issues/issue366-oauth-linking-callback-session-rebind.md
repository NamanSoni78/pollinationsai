# Issue 366 — OAuth account-linking demo: callback never re-verifies the session user → linking CSRF steals the victim's delegated key into the attacker's account

- **Severity:** High (delegation theft of a spend-capable key in the officially referenced integration recipe; capped by the victim's approved budget/permissions, revocable in the dashboard)
- **Status:** Confirmed by isolated RED→GREEN execution (2026-12-15, against upstream `main` @ `a0b9111421`; no production request made, $0 spend)
- **Affected:** `packages/examples/oauth-account-linking-demo/server.js:139-180` (callback), `:121-137` (connect binds state), `:63-66` (`currentUser` hardwire), README swap instruction — upstream `pollinations/pollinations` main @ `a0b9111421` (2026-12-14)
- **Fix:** fork PR [#434](https://github.com/NamanSoni78/pollinationsai/pull/434) (branch `solution366-oauth-linking-callback-session-rebind`, off upstream `main` @ `a0b9111421`)

## Summary

The account-linking demo is the official "Connect an existing user database" OAuth recipe — linked from `packages/README.md:25-31` ("dependency-free OAuth recipes … optional server-side account linking and encrypted delegated-key storage") and from the protocol guide `BRING_YOUR_OWN_POLLEN.md:196-197`. `/connect` binds the OAuth state + PKCE verifier to the initiating user's DB row (`saveLogin.run(state, user.id, …)`, server.js:126). But `/callback` consumes that state and stores the delegated access token under `login.user_id` (`saveConnection.run(login.user_id, …)`, server.js:174-178) **without ever re-checking who the current session user is**. The state binding lives in a server DB row keyed to the *initiator*, while the flow is completed in whatever browser follows the redirect — the victim's.

PKCE, the state parameter, single-use states, and redirect_uri registration are all correctly implemented — **none of them defend against this**, because the attack never tampers with the OAuth protocol; it only changes *whose browser completes* an attacker-initiated flow.

## Attack path (end to end)

1. Attacker is app user A (any registered user of an integrator's app). They GET `/connect` — server binds `state=S` + verifier to A's user row and 302s to `enter.pollinations.ai/authorize?…&state=S`.
2. Attacker does not follow the redirect; instead they send that authorize URL to the victim (forum post, chat message, "click to connect your Pollinations account").
3. Victim is logged into enter.pollinations.ai as *themselves* and into the app as *themselves* (user B). They click, see the **genuine** Pollinations consent screen for the app, and approve.
4. enter redirects the **victim's** browser to `/callback?code=…&state=S`. The demo consumes state `S` (bound to attacker A), exchanges the code — which enter issued for the **victim's** account — and stores the victim's delegated access token **under attacker A's user row**.
5. Attacker calls `POST /generate` in their own session; the demo decrypts and spends the **victim's** delegated key (`server.js:186-196`).

Impact: the attacker can spend the victim's Pollen through the app until the victim notices and revokes the app connection in their dashboard. The victim's approval screen showed only the app's requested scopes — nothing indicated the token would land in another user's row.

## Why the shipped demo doesn't mask this

As shipped, `currentUser()` is hardwired to return user 1 (server.js:64-66), so the demo alone is single-user and not exploitable. But the README explicitly instructs integrators: *"In a real app, replace `currentUser()` with your existing authenticated-session lookup; the OAuth code does not implement a second login system."* The OAuth code — including the unguarded callback — is presented as complete. Every integrator who follows the official recipe inherits the hole, and the pattern is the second of the two officially linked OAuth recipes.

## Proof (isolated, non-destructive)

Full harness: fake `enter.pollinations.ai` (authorize/token/userinfo) + fake `gen.pollinations.ai` (captures the Authorization header actually spent), all on localhost; the demo server run with **only** the README-instructed `currentUser()` → session-cookie lookup swap applied (diff audited: `callback()` byte-identical to upstream; 10 changed lines, all the swap + mechanical `request` plumbing).

**RED (upstream `a0b9111421`):**

```text
[1] attacker /connect            -> authorize URL (state bound to attacker's row)
[2] victim follows it (own IdP + app session) -> IdP redirects VICTIM to /callback
[3] victim /callback             -> HTTP 302 /            (silent success!)
[4] attacker POST /generate      -> HTTP 200: hello
    gen.pollinations.ai received: ["Bearer sk_TOKEN_OF_victim"]
RESULT: DELEGATION THEFT PROVEN — attacker user 1 spent the VICTIM's delegated token.
```

**GREEN (fix branch `solution366-oauth-linking-callback-session-rebind`, same attack):**

```text
[3] victim /callback             -> HTTP 500   (flow aborted, nothing stored)
[4] attacker POST /generate      -> HTTP 401: Connect Pollinations first.
    gen received: []
GREEN: linking CSRF blocked.
```

**Happy-path control (fix branch, shipped single-user demo, no swap):**
connect → authorize → callback → 302 `/` → `POST /generate` → 200, spends the owner's own token. The fix does not change the shipped demo's behavior.

## Root cause

`callback()` treated possession of a valid state as proof of identity, but the state is a server-side row keyed to the *initiator*, while the callback runs in the *completer's* browser session. Classic OAuth account-linking CSRF: the resource-owner authorization and the app-side session must be reconciled at callback time, not just at flow start.

Contrast: `packages/auth` (the SDK) is structurally immune to this class — it binds the state to a browser cookie (`state` in an HttpOnly SameSite=Lax cookie scoped to `/auth/callback`), so the initiator and completer are the same browser by construction. The dependency-free demo predates that discipline and was the one surface in the OAuth family without it.

## Fix (minimal, 20 insertions / 12 deletions)

- Thread `request` through `home` / `connect` / `callback` / `generate` (router passes it).
- In `callback()`, immediately after consuming the state: `if (currentUser(request)?.id !== login.user_id) throw new Error("OAuth session changed during the flow.")`.
- `currentUser(request)` now takes the request (demo body ignores it), so an integrator's README-instructed session swap **inherits the callback re-check by construction** — the check cannot be forgotten during the swap.
- README: documents that the lookup must resolve the user from the request and why (linking CSRF), so the security contract of the swap is explicit.

## Notes for maintainers

- The browser-only demo (`oauth-client-demo`) is **not** affected (client-side PKCE, no server-side binding; verified clean this round).
- This is not the same surface as ledger issue 9 (enter's own Discord Better Auth callback state replay) — that is platform auth, this is the integration recipe.
- No production endpoint was touched; enter's real consent flow was only read, never called. $0 spend.

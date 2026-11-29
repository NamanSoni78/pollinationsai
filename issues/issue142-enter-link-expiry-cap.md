# Issue 142 — `/authorize?expiry=` can pre-fill an effectively unlimited key lifetime (budget is capped, expiry is not)

- **Severity:** Medium (a phished consent link grants a key that does not expire for 100 years; the value is pre-filled and easy to miss, and the neighbouring budget is already capped for exactly this reason)
- **Affected:** `shared/auth/authorize-config.ts:188-194` (`getAuthorizeInitialPermissions`), reached from `enter.pollinations.ai/frontend/src/routes/authorize.tsx:32-44` (`validateSearch` passes `expiry` through as any number) and `frontend/src/components/keys/key-limit-input.tsx` (input has `min` but no `max`) — upstream `pollinations/pollinations` main @ `dadff546` (2026-11-29)
- **Fix branch:** `solution142-enter-link-expiry-cap` (`97e1690`, off `dadff546`) — fork PR [#160](https://github.com/NamanSoni78/pollinationsai/pull/160)
- **Dedup:** no filed issue covers the consent-link expiry default; `git grep -l "expiry" issues/` returns only issue 61 (coordinator reservation) and issue 33 (E2B login never expires). Issue 133 is a dependency advisory, issue 23 is Stripe refunds.

## Root cause

`getAuthorizeInitialPermissions` clamps one of the two link-controlled limits and not the other:

```ts
pollenBudget: Math.max(
    0,
    Math.min(budget ?? DEFAULT_CONSENT_BUDGET, MAX_LINK_CONSENT_BUDGET),   // 10
),
expiryDays: expiry ?? DEFAULT_CONSENT_EXPIRY_DAYS,                        // no cap
```

The rest of the path does not constrain it either:

- `authorize.tsx` `validateSearch` types `expiry?: number | null` and copies it verbatim.
- `KeyLimitInput` sets `min: 1 / 86400` but no `max`, so the form accepts any number.
- The server only requires a positive `expiresIn` that produces a valid date (`shared/auth/api-key-expires-in.ts`), and `expiryDaysToExpiresIn` is a plain multiply.

So this link pre-fills a 100-year key:

```
https://enter.pollinations.ai/authorize?...&expiry=36500
```

## Impact

A phishing link that gets the user to click "Allow" yields a key with a 100-year lifetime instead of the 7-day default. The number is visible in the consent form, but it is pre-filled, not typed by the user, and easy to overlook; the budget beside it is capped to 10 precisely because a link should not grant more than the user would choose by hand. Combined with the legacy flow naming the app only by redirect hostname, this is the standard "consent link grants more than the user would pick" class (CWE-269 / improper privilege management).

The user can still shorten the value by hand — the fix does not remove that, it only stops the link from choosing it.

## Safe reproduction (deterministic offline; $0 live)

`enter.pollinations.ai/test/authorize-config.test.ts` — two cases mirroring the existing `caps the budget a link can pre-fill` test:

```ts
expect(getAuthorizeInitialPermissions({ expiry: 36_500 }).expiryDays).toBe(90);
expect(getAuthorizeInitialPermissions({ expiry: 3 }).expiryDays).toBe(3);
expect(getAuthorizeInitialPermissions({ expiry: -5 }).expiryDays).toBe(0);
```

- **Unpatched `dadff546`:** `expiry: 36_500` → **36500**; `expiry: -5` → **-5** (a negative lifetime reaches `expiryDaysToExpiresIn` and is rejected only by the server schema).
- **Fixed:** 36500 → **90**, 3 → 3, -5 → 0.

Non-destructive live check (no billing): open `/authorize?...&expiry=36500` — the consent form's Expiry field shows `36500` on unpatched code, `90` with the fix.

## Fix (`solution142-enter-link-expiry-cap`)

```ts
/** The longest key lifetime a link can pre-fill. */
export const MAX_LINK_CONSENT_EXPIRY_DAYS = 90;

expiryDays: Math.max(
    0,
    Math.min(expiry ?? DEFAULT_CONSENT_EXPIRY_DAYS, MAX_LINK_CONSENT_EXPIRY_DAYS),
),
```

90 days is well above every value used in the repo (docs use `expiry=7`, pi-workbench `expiry=1`) and far below "forever". The user can still type a longer lifetime in the consent form; only the link's pre-fill is capped. This is the exact shape of the existing budget clamp (`MAX_LINK_CONSENT_BUDGET`), so no new concept is introduced.

## Verification

- RED on unpatched main: **2 failed** (`expected 36500 to be undefined`, `expected -5 to be +0`).
- GREEN with the fix: **44/44** in `enter.pollinations.ai/test/authorize-config.test.ts`.
- `npx tsc --noEmit` in `enter.pollinations.ai`: only two pre-existing errors in `frontend/src/lib/{create,update}-api-key.ts` (`accountPermissions` string-vs-union), unrelated to this change.
- Live probes: **$0**.

## Notes for reviewers

- The clamp is deliberately at the *initial state*, not in the input: a user who genuinely wants a 10-year key can still type it, exactly as they can raise the budget past 10.
- A follow-up could enforce a server-side maximum for `expiresIn` on key creation; that is a product decision (the dashboard allows "no expiry") and is out of scope for the link-default fix.

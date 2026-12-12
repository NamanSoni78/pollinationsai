# Issue 251 — OAuth Client ID Metadata Document allows first-party host spoofing via user-deployed `*.pollinations.app` sites (+ uncancelled non-200 streams)

- **Severity:** High (OAuth consent screen first-party brand/host spoofing via user-hosted Pollinations Sites + Worker stream leak on unauthenticated `/api/app-lookup`)
- **Affected (HEAD `15c191d`):**
  - `enter.pollinations.ai/src/services/client-metadata.ts:39-51`
  - `enter.pollinations.ai/src/routes/app-lookup.ts:95`
  - `enter.pollinations.ai/src/routes/sites.ts:213` (`https://<name>.pollinations.app`)
- **Fix branch:** `solution251-client-metadata-pollinations-app-spoof` (`ac21a71`, off `origin/main` `15c191d`) — fork PR [#269](https://github.com/NamanSoni78/pollinationsai/pull/269)
- **Dedup:** Checked `issues/` through #250; no prior entry covers `client-metadata.ts` allowing `*.pollinations.app` user sites or leaking non-200 bodies.

## Root cause

`fetchClientMetadata` explicitly blocks `/(^|\.)(pollinations|myceli)\.ai\.?$/` because Pollinations hosts serve user uploads (`media.pollinations.ai`) that would otherwise appear as first-party hosts on the OAuth consent screen. However, it omitted `pollinations.app`, where any user can deploy arbitrary static JSON files at `https://<any-name>.pollinations.app/client.json` via Pollinations Sites — allowing an untrusted app to present a first-party-looking `*.pollinations.app` `clientHost` on the consent screen. Additionally, `if (response.status !== 200) return null;` returned without cancelling `response.body`.

## Safe offline verification ($0 live spend)

Offline `node --test` (`test_client_metadata.mjs`): **RED on `15c191d`** (`official-login.pollinations.app` passed the regex; non-200 body not cancelled) → **GREEN on `ac21a71`**.

## Fix

Extended the blocked-host regex in `enter.pollinations.ai/src/services/client-metadata.ts` to `/(^|\.)((pollinations|myceli)\.ai|pollinations\.app)\.?$/i` and added `await response.body?.cancel()` before returning `null` on non-200 responses.

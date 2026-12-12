# Issue 227: `PUT /account/sites/:name` Publish/Delete & Publish/Block Race Leaves Orphaned Live Sites

- **Severity:** High
- **Affected Files:**
  - `enter.pollinations.ai/src/routes/sites.ts` (`PUT /:name`)
  - `enter.pollinations.ai/src/services/sites.ts` (`removeUserSites`)
- **Fix Branch:** `solution227-sites-publish-delete-block-race` (`b7b6b74`)
- **Base Commit:** `origin/main` (`c936d1f`)

## Root Cause
1. In `PUT /account/sites/:name`, the post-`publishSite()` D1 `UPDATE` omitted `isNull(site.blockedAt)` and did not handle an empty `.returning()` result when a concurrent `DELETE /account/sites/:name` removed the row or an admin blocked the site while `publishSite()` was in flight. The handler crashed in `toResponse(c.env, undefined)` (or updated a blocked site) without rolling back the freshly published Cloudflare Workers for Platforms script.
2. In `removeUserSites()`, when 0 non-blocked D1 rows existed, the function returned early without issuing the tag-based Cloudflare `DELETE` (`user-<userId>:yes`), allowing orphaned scripts from in-flight publishes to survive account deletion permanently.

## Impact
Concurrent publish/delete or publish/block requests could bypass `SITE_LIMITS.sites` (5 sites), keep ghost sites live on `*.pollinations.app` after deletion or account removal, or resurrect admin-blocked sites.

## Fix
1. Added `isNull(site.blockedAt)` to the post-publish `UPDATE` predicate in `enter.pollinations.ai/src/routes/sites.ts`.
2. When `!row` is returned, re-read `current = await findSite(db, name)`, roll back via `await deleteSite(c.env, name)` whenever `!current || current.userId === user.id`, and invoke `requireUsable(current, user.id)` to return the accurate 403/404/409 status.
3. In `enter.pollinations.ai/src/services/sites.ts` (`removeUserSites`), still execute the tag-based Cloudflare `DELETE` whenever Cloudflare site credentials (`CODE_AGENT_DEPLOY_API_TOKEN` and `SITES_DISPATCH_NAMESPACE`) are configured, even if 0 non-blocked D1 rows are present.

## Offline Verification
- Verified with `esbuild` + Node 24 (`test_221.mjs`):
  - **Before (RED):** `routes/sites.ts` lacked `isNull(site.blockedAt)` and rollback on empty `UPDATE`; `removeUserSites` made 0 Cloudflare `DELETE` calls when D1 returned 0 rows.
  - **After (GREEN):** Post-publish `UPDATE` guards `isNull(site.blockedAt)` and rolls back via `deleteSite`; `removeUserSites` issues the tag-based Cloudflare `DELETE` (`tags=user-user_race_1%3Ayes`) even with 0 D1 rows.
- **Live-probe spend:** `$0` (strictly offline).

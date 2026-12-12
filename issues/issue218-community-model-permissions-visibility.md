# Issue 218 — Private & Banned Community Model Existence/Modality Oracle and Cross-Tenant API Key Scoping

- **Severity:** High (cross-tenant information disclosure + broken authorization invariant)
- **Affected:**
  - `shared/registry/model-permissions.ts:164-222` (`communityModels`), `:58-161` (`toModelPermissions`, `keyAllowsModelPermissions`, `filterKnownModelPermissions`, `resolveModelPermissions`)
  - `shared/auth/api-key-creation.ts:276` (`createApiKeyForUser`)
  - `enter.pollinations.ai/src/routes/account.ts:281, 340, 2129, 2139, 2314, 2359`
- **Base commit:** `pollinations/pollinations` `main` @ `c936d1f` (2026-12-12)
- **Fix branch:** `solution218-community-model-permissions-visibility` (`943648e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/240

## Root Cause

`communityModels()` in `shared/registry/model-permissions.ts` resolves any `community_endpoint` row matching `(user.githubUsername, community_endpoint.name)` without checking:
1. whether the model's `ownerUserId` matches the requesting user,
2. the row's effective visibility via `effectiveCommunityEndpointVisibility(visibility, pendingVisibility, pendingAt)` (including the 3-hour private-to-public publication delay), or
3. whether the model owner is banned via `isUserBanned(row)`.

This contradicts the concealment invariant documented in `enter.pollinations.ai/src/routes/community-endpoints/fallbacks.ts:47-61` ("Private rows owned by someone else must look identical to a missing row") and enforced at inference time in `gen.pollinations.ai/src/community-models.ts:140`.

## Impact

1. **Private Model Existence Oracle:** Submitting another tenant's private community model ID in `allowedModels` on `POST /api/account/keys` or `PATCH /api/account/keys/:id` succeeds (`200 OK`) whereas non-existent models fail (`400 Bad Request`).
2. **Private Model Modality Oracle:** When creating or editing keys via a category-restricted `account:keys` API key, `grantFromCallerKey` -> `keyAllowsModelPermissions` compares the caller key's category against the private row's `category` derived from `type` and `payload.modality`, leaking whether a private model is `text`, `image`, `video`, `audio`, or `embedding`.
3. **Cross-Tenant & Banned-Owner Key Scoping:** Callers can persist private or banned-owner community model IDs into their own API key permissions, and `filterKnownModelPermissions` preserves models that another owner later made private when inheriting permissions.

## Safe Offline Verification (`$0` live spend)

- Transpiled all 3 modified TypeScript files with `esbuild` (`0` errors).
- Verified via offline `node --test` (`2/2` pass) that private, pending-public, and banned-owner rows are concealed from non-owners while owner access to private models and non-owner access to public unbanned models are preserved.

## Fix

- Thread `ownerUserId?: string` through `toModelPermissions`, `keyAllowsModelPermissions`, `filterKnownModelPermissions`, `resolveModelPermissions`, and `communityModels` in `shared/registry/model-permissions.ts`.
- Select `ownerUserId`, `visibility`, `pendingVisibility`, `pendingAt`, `banned`, and `banExpires` in `communityModels()` and skip any row where `isUserBanned(row)` is true or where `row.ownerUserId !== ownerUserId` and `effectiveCommunityEndpointVisibility(...) !== "public"`.
- Pass `userId` / `user.id` / `key.referenceId` from `shared/auth/api-key-creation.ts` and `enter.pollinations.ai/src/routes/account.ts`.

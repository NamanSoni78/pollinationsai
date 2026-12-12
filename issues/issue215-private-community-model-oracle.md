# Issue 215 — Private Community Model Existence & Modality Oracle + Cross-Tenant Key Scoping

- **Severity:** High
- **Target:** `shared/registry/model-permissions.ts` (`lines 58-222`), `shared/auth/api-key-creation.ts`, `enter.pollinations.ai/src/routes/account.ts`
- **Branch:** `solution215-private-community-model-oracle`
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/247

## Root Cause
`communityModels()` queried `schema.communityEndpoint` joined with `schema.user` filtering only on `name` and `githubUsername`, without checking `ownerUserId`, `visibility`, `pendingVisibility`, or `pendingAt`. This violated the private-model concealment invariant, enabling any authenticated user to probe another user's private community model via `POST /api/account/keys` or `PATCH /api/account/keys/:id` (existence oracle), infer its modality via category-scoped delegated key creation (modality oracle), and store another user's private model in their key permissions.

## Fix
- Threaded `ownerUserId` through `toModelPermissions`, `keyAllowsModelPermissions`, `filterKnownModelPermissions`, `resolveModelPermissions`, and `communityModels`, filtering out private endpoints owned by other users via `effectiveCommunityEndpointVisibility`.
- Passed `user.id` / `userId` at all call sites in `shared/auth/api-key-creation.ts` and `enter.pollinations.ai/src/routes/account.ts` (including `grantFromCallerKey`).

## Offline Verification
- Verified TypeScript transpile cleanly via `esbuild` on `model-permissions.ts`, `api-key-creation.ts`, and `account.ts` ($0 live spend, no production probes).

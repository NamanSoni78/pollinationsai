# Issue #315: Stale Drizzle Journal Makes the Next `gen:migrations` Output Unappliable — `migrate:production` and All Production Deploys Hard-Fail

- **Severity**: High (deploy outage + CI/bootstrap outage class)
- **Affected**: `enter.pollinations.ai/drizzle/meta/_journal.json` (ends at idx 67 = `0088_better_auth_1_7`), `meta/0088_snapshot.json` (21 tables), the fifteen hand-written migrations `0066–0087 partial` + `0089–0099` (schema-changing, unjournaled), `.github/workflows/deploy-cloudflare-production.yml:147,152` (every deploy job `needs: [changes, migrate]`), `enter.pollinations.ai/test/setup/apply-migrations.ts:5` + `media.pollinations.ai` twin (CI applies all 103 files), `package.json:25` `gen:migrations` / `:33` `migrate:production`.
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution314-drizzle-journal-resync` (branch namespace; `0f...` — see PR)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/351
- **Dedup**: registry-wide grep (281 issue files) has no journal/generate/provenance finding; the closest is issue 103's passing remark "journal frozen since 0065" (a rewards-index performance finding, different root cause and impact). W47-B verified ORM call-sites and migrations 0083/0084 only. Round-127 AUDIT-D discovered this fresh.

## Root Cause

Since `0088` (2026-12-02, the last drizzle-kit-generated migration), ten hand-written migrations (`0089`–`0099`, 2026-12-04→12-10) plus the earlier unjournaled `0066`–`0087` changed the D1 schema without touching the drizzle journal or snapshots, while the TS schema was kept current. `drizzle-kit generate` diffs the TS schema against the **last journaled snapshot** (0088 = 21 tables; current = 26), so it re-emits DDL production already has — and numbers the file from `last journal idx + 1` = **`0068_`**, which sorts **before** the hand-written `0069+` files:

1. **Existing production**: `wrangler d1 migrations apply` dies on the first statement (`table 'media_extension' already exists`); wrangler never records the failed file, so every retry keeps failing; the `migrate` CI job fails and **every deploy job is skipped** (all gate on `needs: [changes, migrate]`) — the release pipeline for enter/gen/media/apps blocks until the phantom DDL is hand-stripped or the journal repaired.
2. **Fresh environments** (new dev clones, staging D1, DR replay): the `0068_`-numbered file sorts mid-chain → bootstrap fails at a different point (`table 'site' already exists` at `0075_site.sql`).
3. **CI**: once the phantom file is committed, the enter+media test setups (which apply all 103 files to a fresh per-file D1) fail wholesale.

The migration receipt gate (`.github/scripts/production-d1-schema.py`) cannot catch this class: it fingerprints filenames and refuses edits/deletions of already-applied files — not content that duplicates live schema.

## Safe Offline Reproduction (RED, $0 live spend)

Run the repo's own `drizzle-kit generate` (repo `drizzle.config.ts` schema list) against the base tree: it emits `0068_living_husk.sql` containing `CREATE TABLE media_extension/azure_sandbox/sandbox_keep/sandbox_port/site`, `ALTER apikey ADD quest_pollen_only`, `ALTER device_code ADD models/budget/expiry_days`, `ALTER media_item ADD name/stored_at/check_after` + 3 indexes, `ALTER user ADD` 5 columns + 2 indexes, `idx_account_provider_subject`, `idx_rewards_claimed_at` — re-runs of 0069/0074/0075/0076/0079/0080/0081/0082/0091/0092/0093/0095/0096/0098. Then `wrangler d1 migrations apply --local` on the real 103-file chain + the phantom → `ERROR table 'media_extension' already exists at offset 13: SQLITE_ERROR`. (Full sim harness preserved in the round-127 audit scratch: `scratch/R127-D/`.)

## Fix

Journal the existing `0099_docs-oauth-client` migration (journal idx 99, tag matching the real file) with a snapshot of the **current** schema (26 tables, `prevId` chained to `0088`'s id → `meta/0099_snapshot.json`). **No `.sql` file is added or changed** — the receipt-gated applied chain stays byte-identical; only drizzle-kit's metadata catches up, so `generate` numbers the next file `0100_` (sorting after every applied file).

## Verification (offline, repo's own tooling)

- **RED (base `4378408`)**: `drizzle-kit generate` → phantom `0068_living_husk.sql` (above); wrangler apply fails.
- **GREEN (patched)**: `drizzle-kit generate` → **"No schema changes, nothing to migrate"**.
- **Positive control**: adding a test column to the TS schema generates `0100_resync_positive_control.sql` containing only `ALTER TABLE \`site\` ADD \`resync_test_column\` integer;` — clean delta, correct sort position.
- No changes to any `.sql` file (103 files byte-identical); test-setup application unaffected; receipt gate unaffected (no filename edits/deletions).
- Live spend: **$0** (strictly offline).

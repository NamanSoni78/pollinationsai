# Issue 355 — Gen's production worker has no observability stanza while enter/media/every MCP worker pin invocation logs off: Worker Logs (default-on in wrangler v4) record `request.url` + path on every request, and gen's `/text/:prompt`, `/image/:prompt` and `/audio/:text` routes carry the **full prompt in the path** — every generation request's prompt lands verbatim in Cloudflare Workers Logs

- **Severity:** High (platform-wide prompt disclosure into the exact log surface the just-merged telemetry wave #22236/#22237/#22238 scrubbed everywhere else; the repo's own media comment documents the same class: "Invocation logs stay off: they record request URLs" + the log-event billing angle under a flood)
- **Affected (upstream `95915e530f`, 2026-12-13):**
  - `gen.pollinations.ai/wrangler.toml` — **no `[env.production.observability]` stanza at all** (grep-verified), while `enter.pollinations.ai/wrangler.toml:142-150` and `media.pollinations.ai/wrangler.toml:148-153` both pin `redact_query_string = true` + `logs.invocation_logs = false`, and #22237 added the stanza to all 16 `apps/mcp` wrangler configs
  - Cloudflare's documented default: observability **enabled by default** for Workers created/updated with wrangler ≥ 3.78 (repo pins `wrangler ^4.151.0`), invocation logs record `request.url`, `path` and `search` (developers.cloudflare.com/workers/observability/logs/workers-logs)
  - `gen.pollinations.ai/src/routes/proxy.ts:997` `"/text/:prompt{[\s\S]+}"`, `:1042` `"/image/:prompt{[\s\S]+}"`, `:1254` `"/audio/:text"` — the prompt is the URL **path**, so `redact_query_string` (the only redaction knob) cannot help; only `invocation_logs = false` does
  - Gen is deployed by plain `wrangler deploy --env production` (`.github/workflows/deploy-cloudflare-production.yml:443-445` `npm run deploy:production --workspace pollinations-gen`) — no config override in the pipeline, so the wrangler default applies
- **Fix branch:** `solution355-gen-invocation-logs-off` (`0ea7e82221`, off `upstream/main 95915e530f`) — **PR:** [#416](https://github.com/NamanSoni78/pollinationsai/pull/416) (upstream PR creation 403s for this token — the standing fork fallback)
- **Dedup / lineage:** no ledger entry covers invocation logs or gen's wrangler observability (issue 256 is Grafana CSRF). This is a **missed sibling of the merged wave itself**: #22236/#22237/#22238's stated goal is "keep request and provider content out of error, usage, request and auth logs" — the wave pinned the config stanza on enter/media/MCP and scrubbed telemetry in source, but skipped gen, the one worker whose prompt-in-path routes make the stanza mandatory. The local dry-run verification path (`wrangler deploy --dry-run`) errors on the repo's `?raw` asset loaders in this sandbox (unrelated loader config), so the config-default leg rests on the documented wrangler default + the maintainers' own stanza comments on the sibling workers.

## Root cause

The wave's config leg was applied per-worker (enter, media, 16 MCP configs) and gen was simply not in the list. Gen is also the only worker whose unredactable content rides in the URL path rather than the query string — media's comment ("they record request URLs, which can carry ?key=") documents the weaker variant of exactly this exposure.

## Impact

- Every `/text/<prompt>`, `/image/<prompt>`, `/audio/<text>` request at production traffic volumes writes the caller's full prompt into Cloudflare Workers Logs invocation logs — visible to everyone with dashboard access, subject to CF retention, and ingest-billed per event (a bad-key flood also runs up log ingestion).
- The disclosure class is the one the upstream wave just spent three PRs removing from source telemetry; the config surface re-introduces it platform-wide.

## Safe offline verification ($0 live spend, deterministic)

New config-pin suite `gen.pollinations.ai/test/wrangler-observability.test.ts` (the established `?raw` inline import — `service-providers.test.ts` pattern — because workerd tests cannot read disk):

- **RED on pristine `95915e530f`:** the production observability stanza does not exist → the `invocation_logs = false` assertion fails.
- **GREEN on branch:** 2/2 — asserts `[env.production.observability]` carries `redact_query_string = true` and `[env.production.observability.logs]` carries `invocation_logs = false`, plus a control that the prompt-carrying routes still exist on the gen worker (the conditions that make the stanza mandatory).
- Config-only change: no runtime code touched; `biome check` clean.

## Fix (fork PR #416)

Add the exact stanza enter/media carry (with a comment explaining why query-string redaction cannot help gen), to `gen.pollinations.ai/wrangler.toml` `[env.production]`:

```toml
[env.production.observability]
enabled = true
head_sampling_rate = 1
redact_query_string = true

[env.production.observability.logs]
enabled = true
invocation_logs = false
```

Below-gate siblings recorded, not fixed: `apps/mama-barbara/wrangler.jsonc:11` and `operations/monitoring/infra-watch/wrangler.jsonc:8` enable observability without `invocation_logs = false` (static URL surfaces, low impact); gen's `[env.staging]` also lacks the stanza — kept consistent with the wave's own convention, which pins production only (enter/media staging alike).

**Spend:** `$0` live (offline source audit + config test; bounty key untouched).

# AGENT_PROGRESS

## Wave 1 (6 agents, launched 2026-11-17)

| Agent | Scope | Status |
|---|---|---|
| W1-A | enter auth/session/keys/OAuth | launching |
| W1-B | enter payments/x402/topup/payouts | launching |
| W1-C | gen realtime WS + presence | launching |
| W1-D | gen audio/text/image routes | launching |
| W1-E | apps MCP servers | launching |
| W1-F | shared billing/auth/infra | launching |

## Wave 30 (4 agents, launched 2026-11-18, session 28 / cron 536599)

| Agent | Scope | Status |
|---|---|---|
| W30-A | enter quests/referrals/balance/auth | clean (0 gated findings; decisive guards documented) |
| W30-B | gen under-audited routes (sites/docs/userImage/routes/media/embeddings/middleware) | 1 gated finding → issue 100 |
| W30-C | durable objects + realtime + billing primitives | 1 gated finding → issue 101; 2 below-gate (frame governance, handoff-route dup of solution57) |
| W30-D | apps + operations + .github/workflows | 1 gated finding → issue 102; verified-clean inventory recorded |

## Wave 31 (5 agents, launched 2026-11-19, session 30 / cron 536170)

| Agent | Scope | Status |
|---|---|---|
| W31-A | enter routes with line-priority on never-audited files (github-secret-scanning, unsubscribe, session-token, status-notice, url-utils, integrations, app-lookup) | 2 gated findings → issue 105 (webhook pre-verify 2× buffering + parseFormOrJsonBody on 4 anonymous endpoints); rest verified clean with evidence |
| W31-B | gen under-audited routes (docs-samples, e2b-docs, azure-sandboxes, transcription-response, generation-executor, seo, model-catalog, mcp-card, jobs, docs) | clean (0 gated findings); below-gate handoffs to solution57/issue-87-98/issue-93 owners recorded |
| W31-C | shared/packages billing+auth core (atomic ops, x402, Stripe, JWTs, grants) | clean; 1 investigated-and-excluded hardening note (x402 questPollenOnly) |
| W31-D | media worker + community serve path + 3D/download legs | 1 gated finding → issue 106 (MediaUpload.put unbounded generation-write buffering, community speech feed) |
| W31-E | apps fleet + operations + all 43 workflows | clean; 3 new below-gate observations recorded (composio callbackUrl, floret anonymous routes, mcp coreUtils timeouts) |

## Wave 36 (5 agents, launched 2026-11-19, session 34 / cron 536170 / task AutoSecAudit_Pollinations)

| Agent | Scope | Status |
|---|---|---|
| W36-A | numeric/count/array parameter amplification matrix (image/video/audio/3d/text/embeddings/realtime) | clean (0 gated findings; exhaustive parameter table + 12 below-gate residuals recorded) |
| W36-B | rate-sheet + billing-parity fresh sweep (416-entry registry dump, every modality) | 1 gated finding → issue 113 (OpenRouter image receipt-discard: seedream-4.5 unpriced 4K tier + grok-imagine routes); 9 below-gate recorded |
| W36-C | server-side regex/ReDoS inventory + fresh-commit corners + gen utility files | 1 gated finding → issue 114 (adaptedChat quadratic tool_calls, measured ×4-per-doubling); regex inventory all anchored/linear; 6 below-gate recorded |
| W36-D | enter money/account deep corners (bounty/referral/topup/x400/session/auth-order) | clean (0 gated findings; all money paths transactional-idempotent offline-verified; 12 below-gate recorded) |
| W36-E | apps fleet escalation review + never-audited remainder + workflow deltas | clean (0 gated findings; all below-gate holds stayed below with evidence; 8 below-gate recorded) |

## Wave 37 — round 37 (session 35, cron 536002)

| Agent | Scope | Status |
|---|---|---|
| W37-A | audio surfaces + round-32 handoff verification (every outbound fetch enumerated, pending-branch coverage diffed) | 1 gated finding → issue 115 (SFX-fal/Qwen/SA3-M/L artifact caps+deadlines); ElevenLabs input-driven buffers recorded below gate |
| W37-B | model-fleet billing parity (134 text + 76 image + 40 audio primaries, 196 fallback routes vs cost sheets) | 4 below-gate cache-read sheet residuals recorded (need provider price confirmation); vision/audio/video axes otherwise clean; fresh-range Azure DeepSeek move clean |
| W37-C | enter authz + churn (39 commits classified hunk-by-hunk; money-path second pass; key management) | 1 gated finding → issue 116 (PR payout re-arm); everything else re-verified clean with evidence |
| W37-D | apps/MCP/ops second pass (polli tools, ffmpeg exec surface, exa caps, umbrella, workflows, news, infra-watch) | 0 gated findings (rg `--` below gate); informational: 6 filed fixes verified still unmerged upstream (issues 6/7/11/21/85+94/102) |
| W37-E | gen route body-parse matrix + community residuals + settlement-funnel coverage map | 1 gated finding → issue 117 (declared-header gate bypass); transcription settle companions + community schema verified covered by pending branches |

## Wave 38 — round 38 (session 36, cron 537621, task AutoBugBountyAudit)

| Agent | Scope | Status |
|---|---|---|
| W38-A | fresh-range diff audit (8 commits `30a8939fd..c6badca138` hunk-by-hunk: TTS-HD cost, agents baseModel skip, embeddings rejection, Kilo-on-429, keyless Connect /code, speech seed=-1, quest retirement, APIDOCS) | clean (0 gated findings; 8 per-commit clean verdicts with evidence — the Kilo local-429 fail-closed path, seed cache-identity separation, and quest-source-removal completeness all verified by code-path; 9 below-gate observations) |
| W38-B | audio/transcription settlement residuals gate-pass attempt (round-37 companion notes + every sibling leg; pending-branch coverage branch-diffed) | 0 gated findings (all anomaly-gated cents — the issue-113 every-request differential does not exist in the audio fleet); 7-site class-sweep bundle recorded + the issue-115 deferral-sentence correction (verified by main agent via merge-base branch diffs) |
| W38-C | rate-sheet parity + cache-read pricing confirmation via public provider pages (the 4 round-37 residuals + fresh-range model additions + the 2 unprobed vision surfaces) | 0 gated findings (all 4 residuals unconfirmable — DeepInfra publishes `rate_per_input_token_cached: null` on 3, Alibaba does not list the 4th; nova-2-lite fold-in documented by AWS with vendor evidence, glm-5.3-flashx parity confirmed vs the pinned endpoint; 2 dead OR routes observed) |
| W38-D | apps/MCP fleet + community endpoints second pass (fresh-range + R35-D holds re-verification) | clean (0 gated findings; fleet byte-identical since round 37 — zero commits touched apps/packages/mcp/workflows; community registration + per-fetch validation re-verified; 11 below-gate holds re-verified verbatim) |
| W38-E | enter money/authz + text residuals (oauth.ts rewrite, agents.ts, quest retirement, issue-116 siblings, fresh text changes incl. Kilo fallback billing) | clean (0 gated findings; issue-114/116 fixes re-confirmed still unmerged upstream; 4 below-gate — keyless /code redirectUri server-side validation, apiKey session binding, KV burn race; Kilo cost-ledger note) |

## Wave 39 — round 39 (MCP AuthZ/Identity, Community Endpoints & Transcription Postpaid Sweep)
| Agent | Scope | Status |
|---|---|---|
| W39-A | MCP proxy & downstream apps (`gen.pollinations.ai/src/routes/mcp.ts`, `apps/computer-mcp`, `apps/composio-mcp`) | 2 gated findings → issue 118 (agent-run `x-pollinations-user-github` leak/commit spoofing, PR #133, 35/35 GREEN) + issue 119 (BYOP `redirectOrigin` & `permissions.models` bypass on `/mcp/:serverId`, PR #134, 41/41 GREEN); `pk_` keys killed at `api-key.ts:442` |
| W39-B | Community endpoints & enter authz (`community-endpoints.ts`, `agents.ts`, `oauth.ts`) | clean (0 gated findings; all `community-endpoints.ts` routes enforce `account:keys` + ownership; private code-agent `/sync` killed by existing test contract; keyless `/oauth/code` `redirectUri` held below gate) |
| W39-C | Deferred billing/usage transcription settlement & deadlines (`audio.ts`, `mai-transcription.ts`, `track.ts`, `shared/error.ts`) | 1 gated finding → issue 120 (postpaid `billedUsage`/`providerBilling` preservation on 200 OK schema/JSON failures + 120s `AbortSignal.timeout` deadlines across Azure GPT, xAI, ElevenLabs Scribe, MAI Azure/Vercel Gateway, PR #135, 146/146 GREEN); `gemma-4-26b-a4b-it:deepinfra` held below gate |

## Wave 40 — round 40 (session 37, cron 537621, task AutoBugBountyAudit)
| Agent | Scope | Status |
|---|---|---|
| W41-A | sandbox surfaces first pass (`e2b.ts` 1449 ln, `azure-sandboxes.ts` 514 ln, `machines-mcp`, computer-mcp interplay) | clean (0 gated findings; 14-route-group mount matrix — machines authz airtight cross-tenant; both real weaknesses already filed: issue 97 item 2 / issue 117; 10 kills with evidence) |
| W41-B | least-covered gen routes (`jobs/messages/well-known/model-catalog/model-status/mcp-card/generation-executor/generation-handlers` + docs/seo residuals) | clean (0 gated findings; mount-matrix anomalies = issues 68/97 already filed; job-ID predictability + Range forwarding verified-correct controls; 15 kills) |
| W41-C | 21-app `agent-*` fleet first per-app read | clean (0 gated findings; W36-E verdict confirmed at per-app level with code evidence — caller-pays at 3 independent layers, no scheduled platform-token runs, secrets sweep clean; 8 below-gate holds recorded) |
| W41-D | MCP/tool apps first pass (`network/research/news/calculators/packages-mcp`, `pi-workbench`, `floret`, consumer fleet) | 1 gated finding → issue 121 (floret gateway per-IP rate limit absence on public custom domains, PR #136, gateway tests RED 3/3 → GREEN 9/9); issue 54 re-confirmed open; consumer fleet clean |
| W41-E | packages (auth/sdk/mcp) + pollinations.ai site + workflows residuals | clean (0 gated findings; auth core 18 behaviors test-pinned; sdk header-only auth grep-verified; site zero XSS sinks at this SHA; all 55 workflows base-checkout verified; residuals dedupe to issues 21/48/94) |
## Wave 41 — round 41 (rate-sheet parity, inline-audio JSON TTS, transcription completion, ElevenLabs deadlines)
| Agent | Scope | Status |
|---|---|---|
| W41-A | Rate-sheet & billing parity (TTS-1 HD vs Azure retail, the four cache-read residuals, Kilo fallback parity, full-registry sweep) | 1 gated finding → issue 122 (qwen3.8-2.4t-a95b missing promptCacheWriteTokens, PR #137); TTS-1 HD verified correct; the four residuals NOT-CONFIRMED (public evidence); Kilo parity confirmed; gemma-4-26b:deepinfra cached-line over-billing left for a priced round |
| W41-B | Enter authz + quest money paths (retired-quest payout safety, keyless OAuth, agents.ts ownership) | clean (0 gated; pays-new-users: NO definitive; keyless /code self-impacting only; two hardening notes) |
| W41-C | Gen settlement residuals + fresh-commit corners (the 5 transcription legs, seed=-1 matrix, embeddings residuals) | fed issues 123/124 (the 3 backends issue 120 missed + the TTS inline-JSON legs via R40-E overlap); embeddings parts = issue 55 dup killed; GET/dialogue caps re-killed per the round-37 registry verdict |
| W41-D | Apps/MCP fleet + community endpoints (six handoffs, apps churn, registration bounds) | clean (all six HOLD; exa issue 7 fix still fork-only; wording/test churn only) |
| W41-E | Audio/timeout residuals + unprobed vision (ElevenLabs buffering math, deadline table, vision probeability) | fed issues 123/125 (the inline-JSON TTS family; the deadline sweep); WAV byte cap held below gate with the streaming-RIFF escape hatch; vision probes documented for a paid key |

## Wave 42 — round 42 (fresh-dimension sweep: live pricing drift, never-read enter routes, injection, concurrency, streaming)
| Agent | Scope | Status |
|---|---|---|
| W42-A | Registry pricing parity vs providers' live published prices (the standing DeepInfra/StreamLake residuals + top-15 drift sweep, all evidence fetched today) | 4 candidates; main-agent verification killed 1 (deepseek streamlake — wrong-slug evidence, the pinned -0813 endpoint is at parity) and confirmed 3 → issues 128/129 + flux-3-max; issue 80's rows re-verified still live upstream (unmerged fork fixes); gemma-4-26b cached-line residual re-killed (upstream has no cached line) |
| W42-B | Dedicated first read of the never-audited enter routes (admin, session-token, unsubscribe, referral, quest-grants, quest-leaderboard, sites, device, integrations, github-secret-scanning, account, app-lookup, product-analytics, status-notice) | clean (0 gated findings; every candidate kills against the W31-A/W30-A/round-6/7 kill lists — admin export-token compare, device-approve key hand-off, promo race, quests throttle race, sites races, referral self-credit, session replay) |
| W42-C | Injection families first pass (CRLF/header injection, SSE framing, prototype pollution, ReDoS, canonicalization) | 1 gated finding → issue 127 (trailing-root-dot bypass of `validateUserMediaUrl` — `localhost.`/`foo.localhost.` pass the blocked-name rules; the community sibling strips the dot); CRLF/PP/ReDoS/SSE-framing clean with 3-layer/0-sink evidence |
| W42-D | Concurrency / idempotency / atomicity dedicated first pass (every money path: settle dedup, reserve atomicity, refunds, agent-run replay, KV burn races, D1 batches) | clean (0 gated findings; 20-path protection inventory recorded — the concurrent-overspend semantic dedups to issue 31, the promo race is accepted-by-design, no KV read-modify-write on balances exists) |
| W42-E | Streaming/protocol corners deep pass (SSE chunk-split integrity, framing injection, torn-stream caching, WS, Range) | 2 gated findings → issues 126 (vercelSearch unguarded parse + raw usage throws tear the 200'd public stream, two paid generations settle $0) + 130 (sonilo bare result parse discards the paid receipt); 19 remaining legs catalogued clean with guards |

## Wave 44 — round 44 (cron agent-loop 202611200024, task AutonomousBugBounty)

| Agent | Scope | Status |
|---|---|---|
| W44-A | Stability-on-Bedrock integration deep-dive (params/reference caps, fallback billing, signer reuse, family comparison) | 1 gated finding → issue 131 (settlement drops, incl. the retryable-502 fallback double-spend amplification); below-gate: deadline-less model-owned reference fetch (inherited family), BEDROCK_REGION drift, ~28 MB base64 body |
| W44-B | R2-retry blast radius (write consumers, requestId provenance, settlement ordering, TTL interplay) | clean (0 gated findings; ≤4 s worst-case retry fits every deadline; requestId is nonce-gated telemetry; the billed-but-no-artifact 503-after-charge ordering is pre-existing and pinned-as-intended by #20321's own tests — recorded as a design note) |
| W44-C | fresh-corner sweep (model-evals sinks, never-audited files, registry churn, standing residuals, claim-site staleness) | clean (0 gated findings; registry churn verified descriptions-only; model-evals has no repo-content→shell sink; staleness line-number refresh: cache-before-auth now at routes/proxy.ts:239/253/278/915/944/986 + routes/audio.ts:4920/5043) |
| W44-D | image-fleet settlement-consistency map (38 model files × bare-parse/post-billed-throw inventory vs the filed registry) | 1 gated finding → issue 131 (the only unfiled instance — the new Stability file); top claim killed in personal verification: the xai video download leg is already wrapped on the pending `solution72` branch (diff-verified) — duplicate, not re-filed |

## Wave 44 (concurrent session 40 — cron 536163, task AutonomousAuditWorkflow)

| Agent | Scope | Status |
|---|---|---|
| 44-A | Delta code audit of the 9 fresh upstream commits (`4e662050..4f3585e97`): R2-write-retry semantics, Stability model integration, dashboards/wording, doc-regen leak scan | clean (0 gated findings; 10 rejected candidates recorded — R2 regex non-match = pre-fix behavior, Bedrock non-JSON-200 = issue-130/126 class, deadline-less reference download = issue 20's scope, etc.; the commit's own new tests re-run green: media integration 80/80) |
| 44-B | Registry rate-sheet recount on `4f3585e97` (all 421 models; split-reporting exposure; new-model pricing completeness) | 1 gated finding → issue 132 (`mistral-large-4` vision $0 — missed by issues 46/49/52 and the PR-#61 superset, files-patch verified); F-06 corrections: flux-3-max family now receipt-settled (quotes/preflight drift only), SD-3.5-large free input = deliberate flat-per-image convention; 41 split routes still unpriced, all previously enumerated |
| 44-C | Flagship regression sweep — all 13 consolidated reports' flagship claims re-verified on `4f3585e97` | all LIVE (0 fixed upstream; every cited line byte-identical); staleness notes: registry line numbers shifted by the description rewrite, Pollen→USD wording made quoted comments stale, APIDOCS regen propagated the F-13 3D claim; the Stability post-invoke guards recorded as F-04 family addendum (the concurrent session registered it as issue 131) |
| 44-D | Test-harness baseline at `4f3585e97` (install, affected suites, typecheck) | baselines recorded (text-cache 21/21, media integration 80/80, image 928/928+33/33, effective-prices 1/1); pre-existing reds documented (generation-coordinator sandbox OOM, media tsc 1 error) so fix branches are not blamed |

## Wave 45 — round 45 (session 41, cron 536163, task AutonomousAuditWorkflow)

| Agent | Scope | Status |
|---|---|---|
| 45-A | Dependency-CVE sweep: every production workspace's runtime deps (~120 direct, 413-package prod closure, 30+ lockfiles) vs OSV/npm-audit, with call-site reachability gating | 1 gated finding → issue 133 (zod GHSA-mrhx-c7xc-m3w5, 141x-223x measured amplification, pre-auth gen-isolate kill); every other runtime advisory killed with evidence (better-auth plugins disabled, seroval SSR never invoked, hono jwt/serveStatic unused, undici preconditions absent, 22/27 root audit hits dev-only); follow-ups recorded (MCP server ≥2.3.0, missing lockfiles, wrangler→devDeps) |
| 45-B | codex/playground-record-audio in-flight branch recon (62 commits / 54 files) | clean (client-side playground feature on already-secured endpoints; fetch deadline present, byte caps client-side, no user-URL fetching, no new secrets; one below-gate IndexedDB persistence watch item); day-one diff check at merge time only |

## Wave 47 — round 47 (session 43, cron agent-loop 202611291616, task AutonomousBugAudit)

| Agent | Scope | Status |
|---|---|---|
| W47-A | MCP cost×multiplier pricing, Repo MCP server, MCP server SDK body limits, repo-mcp app | 1 gated finding → issue 136 (repo-mcp `read_file` buffers the whole upstream body before its 512 KiB check, no deadline, repo limiter covers only `search_code`); Repo worker `cost: 0` recorded below gate (accounting only); receipt/key/body-limit controls verified clean |
| W47-B | Enter per-PR quest rewards, standings cache, OAuth demo, payments/topup, auth/session/key routes, `shared/d1-calls.ts` + migrations | clean (0 gated; idempotency-key UNIQUE + `onConflictDoNothing`, GitHub-id-scoped keys, author/label/marker gates, bound-parameter D1, 0083/0084 verified); below-gate: per-PR↔non-per-PR KV-flip race, `hasMergedPr` missing `base:main` |
| W47-C | Media price-quote/balance feature (`quote.ts`, `mediaRequestPrice`, `checkBalance`), new image/video integrations | 1 gated finding → issue 135 (seedance-2.0 adaptive reference-video quote under-price: 5 s default vs up to 15 s billed); below-gate/unverified: chat/responses media path skips `mediaRequestPrice`, community non-primary list quote skip, heygen rate drift = issue-128 class |
| W47-D | apps/floret, ffmpeg-mcp, discord agents, agent-weaver, repo-mcp sync, operations, 47 workflows | 1 gated finding → issue 136 (independent confirmation); ffmpeg `args` validation never landed = already issue 6 (not re-filed); workflow permissions/`pull_request_target`/sync-index verified clean |
| W47-E | text/audio/realtime delta (finish_reason, Gemini OCR/transcribe, SFX fallback, Bedrock cache/guardrails, realtime SDK, hosted-agent file links) | 0 gated; below-gate: `finish_reason=error` 502 drops the paid receipt (issue-92/95 class, policy call), Ling 3.2 Flash / Muse Ember vision input $0 (issue-49/132 class); clean evidence recorded for OCR, Bedrock cache, Transcribe Live, SDK realtime, file links |

## Wave 49 — round 49 (session 45, cron agent-loop, task AutonomousBugAudit)

| Agent | Scope | Status |
|---|---|---|
| Main (delta triage) | 2 fresh commits `fd5c32219..dadff5460` | both fix-only (repo-mcp description wording; Enter x402 zod lockfile) — no new attack surface |
| Main (handoff delivery) | round-48 W48-H e2b body caps + round-47 W47-C chat-media price gap | 2 gated findings delivered → issues 140 (e2b sandbox API unbounded request bodies, 256 KiB bodyLimit) and 141 (chat/responses media entry gate skips mediaRequestPrice, setMediaRequestPrice + message-content images); RED→GREEN both, adjacent suites green, tsc clean |

## Wave 53 — round 53 (session 49, task AutonomousBugAudit)

| Agent | Scope | Status |
|---|---|---|
| W52-A | Visuals MCP server (`apps/mcp/visuals/worker.js`, registry entry, Gen `costFromReceipt` path, SDK tool-error handling) — subagent rate-limited at launch ×3, scope completed by the main agent | 1 gated finding → issue 146 (`page.evaluate()` has no Puppeteer timeout; the 30 s `RENDER_TIMEOUT_MS` never reaches the draw, the CDP protocol default of 180 s does, and the timeout surfaces as an unbilled 502; `browser.close()` undeadlined; `renderChart` has no pre-launch bound). Fix = deadline race → billed 422, bounded close, declared-side refusal; RED (hang + launched) → GREEN 11/11; fork PR #164 |
| W52-B | Polli Beta Discord bot, sandbox deploy script + workflow, weaver workflow/`run.sh`, hosted-agent invocation | clean (0 gated); below-gate: attachment byte cap on model-emitted `media.pollinations.ai` URLs (probabilistic trigger), ungated run count = issue-18 class |
| W52-C | GitHub workflows (`!askpolli`, production/staging/apps deploys, submissions, news, sync), `actions.lock`, CODEOWNERS, `discover.cjs`, `deploy_posts.py`, data-sync, economics dashboard | clean (0 gated); below-gate: `matrix.app.path` in `run:`, `workflow_dispatch` ref pinning, staging token scope, lock coverage |
| W52-D | Gen direct-OpenAI fallbacks, Portkey pin, audio/realtime/registry, shared `decision-model`/`product-pages`, Enter `auth.ts`/prompt-agent/quests/frontend auth, `art.ts` | clean (0 gated); below-gate: `deploy-portkey.sh` git option injection (maintainer-only), dead `gpt-live-transcribe:openai` intent route (fail-closed), fallback margin note |

## Wave 100 — round 100 (session web-9efb568f, 2026-12-12, task AutoSecAudit_Pollinations, Job 536170)

| Agent | Scope | Status |
|---|---|---|
| Main (post-recycle re-sync) | re-clone + fetch + state alignment; baseline re-verify (fleet 195/195 after workspace-install retry) | complete; round-92 work ledgered (consolidation merge + F2 38-leg restore) |
| Main (round-90 handoff lead 86-A) | error-completion gate billedUsage — RED→GREEN worker-level | 1 gated finding delivered → issue 189 (fork PR #215) |
| Main (recovery-queue item 1) | ffmpeg-mcp args guard port to apps/mcp/ffmpeg (original fix 602e5ea80a dropped in #19962's review) | re-landed — RED 18/1 → GREEN 19/19 (fork PR #216, branch reland6-ffmpeg-args-guard) |
| Main (recovery-queue item 12) | issue 141 media chat pricing re-land | closed OBSOLETE — the original fix's own test passes on unpatched fork/main (getDefinedRequestEstimate prices the gate); agent's "estimates 0" claim corrected |

## Wave 126 — round 126 (session web-511147fe, 2026-12-12, task Autonomous Bug Bounty)

| Agent | Scope | Status |
|---|---|---|
| AUDIT-A | gen.pollinations.ai routes + auth→reserve→settle→cache seams | 0 gated; residuals = filed issues (212/1/108/160/180) + below-gate DO-snapshot auth-header hygiene, opt-in bodyLimitedMcpServers, fallback key-scope policy note |
| AUDIT-B | enter.pollinations.ai (auth/oauth/payments/quests/admin/x402) | 0 gated; re-verified clean; exposure = sibling fixes unmerged upstream (204/205/208/251/238/241/242) |
| AUDIT-C | shared billing/auth core + seams (SQLite sim T1-T4) | 0 novel; issue240 regression pinned live at HEAD, 207/213/214 re-confirmed unfixed upstream |
| AUDIT-D | media.pollinations.ai + image/video/3d pipeline + 25 model integrations | 1 gated → **issue 267** (kling/fluxMax fal-queue polling unpinned/unbounded — issue-232 class completion, PR #287) |
| AUDIT-E | apps/ MCP fleet + newest apps (news/network/packages/code-mode/calculators/agents/weaver/bots) | 0 gated; all new-or-changed apps verified clean; Discord slash-mode ed25519 note recorded |
| AUDIT-F | packages/sdk, auth, polli-cli, mcp | 0 novel (argv item = main-agent claim → **issue 268**, PR #288); deferred-queue 252-255 confirmed claimed by siblings |
| AUDIT-G | pollinations.ai + enter frontends (+26,923-line diff re-sweep) | 0 gated; 0 XSS sinks, all redirect sinks validated |
| AUDIT-H | 43 workflows + wrangler + Dockerfiles + actions.lock | 0 gated; ci-pull-request-checks run: interpolation near-miss rejected (zero privilege delta, env-channel before secrets land there) |
| Main | state alignment (fork/main = upstream HEAD + 298 merged sibling PRs, left intact), verification, fixes, PRs #287/#288, issues 267-268, worklog | delivered; $0 live spend; next free index 269 |

## Wave 135 — round 135 (session web-e397797f, 2026-12-12, task Autonomous Bug Bounty / AutoSecAudit_Pollinations; renumbered from 124 after sibling rounds 124-134 landed concurrently)

| Agent | Scope | Status |
|---|---|---|
| W135-A | gen text: systemOneClient deadline/redirect/bounded-reads fix + issue-22 residual audit at HEAD | fix built + RED 0/3 → GREEN 3/3 (real loopback servers: abort, 307 rejection, slow-drip cap); **withheld as duplicate** — siblings filed issues 252/253 in the same window; issue-22 update note delivered |
| W135-B | packages: SDK/CLI URL traversal / argv keys / deadline sweep | argv-keys fix partially built (`f8811ae6b4`) before context exhaustion; **withheld as duplicate** — issues 254/255/268 filed concurrently |
| W135-C | upstream delta (empty at `4378408810`) + 10 unclaimed merged commits + open-PR deep recon (#22013/#22027/#22020/#22002) | 1 gated finding → **issue 305** (PR #22013 $1-cap first-party-fallback subsidy; offline-proven by executing the PR's own code: -$20.75/call) → PR #331; rest clean with evidence |
| W135-D | below-gate escalation (9 holds re-examined at HEAD) | 0 graduated (honest); composio `callbackUrl` hold **CLOSED at HEAD** — drop from ledger; `mcp coreUtils` = issue 243 dup (still live, PR #266 pending); verdicts pinned by 11/11 offline harnesses |
| W135-E | never-claimed-files sweep (2,178 files since 2026-11-20 cross-referenced vs all coordination docs) | 1 gated finding → **issue-152 reland** (quadratic live on main, widened to 3 tag families by #22022, all pending fixes stale) → PR #330; do-not-re-audit gap map recorded; 3 frontend trees re-verified zero XSS sinks |
| W135-F (fix) | reland152: three-family linear scanner (content/summary/title, prefix, `\2` close) | delivered `031100ef66`: 7,176-case equivalence oracle + 28,768 deep-fuzz, 0 divergences; 512 KiB floods ≤11 ms; suite 50/50; biome + wrangler dry-run clean |
| W135-G (fix) | #22013 cap amendment: serving-candidate proxy gate (mirrors the PR's own v1) | delivered `29ee7f67cd`: loss scenario -$20.75 → $0.00 (caller 4.6% → 100% of cost), proxy-served control still $1.00, PR's own tests adapted + new proxy-fallback case; biome clean |

## Wave 127 — round 127 (session web-511147fe cont., 2026-12-12, task Autonomous Bug Bounty)

| Agent | Scope | Status |
|---|---|---|
| R127-A | Full git-history credential scan | TOOL OUTAGE (context deadline) — re-queued |
| R127-B | Third-party upstream PRs (#22045/#22048/#22050) | 0 vulns introduced; verdicts: approve 22050+22045 (XOR 22048), request-changes 22048; flagged #21996 (x402 no-floor migration), #22020, #21974 for next rounds |
| R127-C | Pre-merge review of our 44 upstream-PR branches | 6 broken (4 compile, 1 runtime ReferenceError, 1 stacked/conflicted) + 2 sibling XOR pairs — all repaired by main agent via fast-forward appends; solution199 rebase plan documented |
| R127-D | D1 migrations + schema integrity (sqlite/wrangler sims) | 1 gated finding → **issue 315 / PR #351** (drizzle journal resync — deploy-blocking); 5 below-gate ledger entries; money-path constraints all verified present in the chain |
| R127-E | fork/main integration regression sweep | TOOL OUTAGE — completed by main agent directly: gen tsc 5 error sites vs baseline (solution220 + solution219-stem merges) → repaired via fork PR #344 |
| R127-F | Published npm artifact provenance (7 tarballs) | 1 gated finding → FINDINGS.md R127-F1 (sdk@5.0.1 `latest` published from no committed state, ships pre-stripKeyFromUrl code); zero install scripts ever published; cli@0.1.108 tarball ≡ repo |
| R127-G | Coverage-driven blind-spot inventory (1,112 files) | Inventory complete (622 uncovered, top-25 risk-ranked — bedrock/googleCloudAuth signers, invoice-verification, currency-router, computer shell/git, CommunityCatalog DO, gpu servers); deep-read cut short by tool outage — RE-QUEUED with ready scratch inventory |
| R127-H | OAuth/device/consent cross-implementation divergence | TOOL OUTAGE (unmarshal) — re-queued |
| Main | fork/main repair PR #344; appends to solution220/219-stem/204/203/210/211 (each offline-verified); issue 315 + solution314 + PR #351; WORKLOG/FINDINGS/AGENT_PROGRESS | delivered; $0 live spend; namespaces clarified (issues sequential on issues_mds, branches via ls-remote); next free issue 316 / branch 315 |

## Wave 143 — round 143 (session web-e397797f continuation, 2026-12-12, task Autonomous Bug Bounty)

| Agent | Scope | Status |
|---|---|---|
| R143-PRW | Fresh-PR window #22066/#22050 | Both CLEAN — complete fixes, no sibling gaps, no introduced vulns |
| R143-GEN | 158 uncovered gen.pollinations.ai/src files | 0 gate-passing (executor route table verified not attacker-reachable; 13 below-gate) |
| R143-MCP | 143 uncovered apps/mcp + packages/mcp files | 0 gate-passing (all risky primitives live in already-filed files) |
| R143-OPS1+2 | 443 operations/.github files (two waves; wave 1 session died, report transcribed) | 0 gate-passing (workflows disciplined; SOPS everywhere; 9+9 below-gate) |
| R143-SHARED | 482 shared/enter/sdk/ui files + residual queue A1–A5 | 0 gate-passing; A1–A5 all adjudicated = filed families or absent-at-HEAD |
| R143-CLI (×3 attempts) | 187 uncovered polli-cli + apps/agents files | 0 gate-passing (attempt 3 complete; codex stdin-not-argv verified; 8 below-gate) |
| R143-APPS | 89 apps-mini files (discord-bots/mama-barbara/npcs/auth/llm/examples) | 0 gate-passing (barbara telegram fork deep-audited clean; 9 below-gate) |
| R143-FE | 626 frontend/drizzle/observability/skills files (sink sweeps) | 0 gate-passing (re-confirms zero XSS sinks in first-party frontend) |
| R143-PC1–PC4 | 25 upstream PRs completeness audit (#22033–#22060) | PC1: 2 candidates (computer-mcp flag → deduped to sibling solution202 branch ledger; diff_text cells → **issue 329**); PC2–PC4: 0 new (all gaps deduped to filed issues) |
| Main | Verified PC1 candidates personally (fleet-wide flag grep, three-way diff_text dedup, 5-run CPU harness, RED→GREEN 78/78); delivered solution329 → fork PR #379; WORKLOG/AGENT_PROGRESS round 143 | delivered; $0 live spend; next free index 330 |

## Wave 144 — round 144 (session web-511147fe, 2026-12-12, task Autonomous Bug Bounty)

| Agent | Scope | Status |
|---|---|---|
| R144-A | Fresh-PR window #22069/#22071/#22072 + #22045/#22048 recheck | All CLEAN (KPI analytics / self-inflicted CLI); #22073 (private community models, supersedes #22055) flagged as next round's primary target — verify vs solution218 semantics |
| R144-B | MCP hardening-parity matrix (15 workers × 7 patterns) | 0 net-new (only upstream-sized tool = exa web_fetch_exa, filed 3× issues 7/145/218; rest = filed/trusted-origin/self-bound) |
| R144-C | 14-day hunk sweep (647 commits, ~90 files + pattern greps) | 0 gate-passing (new surface shipped guarded or filed by rounds 137–143); functional docs.ts:532 `aref=` typo ledgered |
| R144-D | Model×middleware interaction audit (12 new/changed models) | **1 gate-passing → issue 333** (HappyWan reference-video preflight under-reserve 23.5×) + 3 below-gate |
| R144-E | Deferred-queue graduation (6 items) | 0 graduations; react-dom 19.3.0 sanitizeURL bundle proof refutes issue269's React claim; 2 reland opportunities re-confirmed (PR #230 pagination, PR #296 gpu) + R127-F1 npm zombie re-verified |
| R144-F | Blind-spot audit (invoice-verification, currency-router, computer, CommunityCatalog, gpu) | AGENT DIED (turn limit) — scope re-covered by overlap + R144-F2 |
| R144-F2 | Invoice-verification deep-read (money path, 7 hunt classes) | Clean end-to-end (Stripe-signed webhook, server-created invoice ids, idempotent batch credit, fail-closed); 4 below-gate residuals |
| Main | Verified HappyWan personally (registry read + PoC rerun 9/9 + fix-check), delivered solution333 (+6 lines, RED→GREEN 14/14, image suite 1196/1196, tsc clean) → fork PR #383; repaired sibling issue326 MD onto issues_mds (lost push); WORKLOG/AGENT_PROGRESS round 144 | delivered; $0 live spend; next free index 334 |

## Round 147 — 2026-12-13 (session web-9efb568f continuation, task AutoSecAudit_Pollinations, Job 536170)

| Agent | Scope | Status |
|---|---|---|
| Main (post-recycle re-sync) | re-clone + fetch + 4-commit delta audit (0f574fc02f/6679fbdb9c/52d1bdc679/bdc4791f2c); fork/main FF push 6679fbdb9c→52d1bdc679 | complete — all 4 fix-only (polli CLI ×2, UI accept wildcard, SDK 202 typed error), zero new attack surface |
| Main (deferred-queue graduation) | round-146 items 2+3 with live fal pricing facts (public model pages, read-only) | issue 344 delivered (heygen-video-1 both tiers synced, RED 4/4→GREEN, PR #397) + issue 345 delivered (mirelo cutover getter, RED 2/3→GREEN, PR #398) |
| Main (kling re-adjudication) | round-146 item 1 vs fal's live pages | BELOW GATE — v3 std 0.084/0.126 + pro 0.112/0.168 + $0.14/unit all exactly at parity today; receipt-less hardening lead re-deferred with evidence (needs a live receipt; questPollenOnly 402s on paidOnly) |
| Main (audio busy-gate) | round-146 item 4 | still blocked on #21974 merge — not pre-filed |

| Main (recovery queue closure) | 5-item verdict pass at `bdc4791f2c` (bug live? open PR? upstream-fixed?) | reland15 EXIF cap → PR #402 (RED 2/7→GREEN, image 1199/1199); reland135 seedance quote → PR #403 (RED 2/15→GREEN, siblings 351/351); AssemblyAI covered by issue 217's open PR #236; repo-mcp fixed upstream #21380 (+issue 206 residual); 3D-16 fixed upstream — queue CLOSED |
| Main (lead 86-C) | round-90 handoff: rate-bucket double-count + ip:unknown shared bucket | KILLED — messages dispatches internally with forwarded headers (single count, by design); executor replay stack has no limiter at all; no ip:unknown bucket on any live path |
| Main (ledger) | Round 147 addendum (re-lands + verdicts + kill evidence) | pushed; $0 live spend; next free index 347 |

## Round 154 — 2026-12-13 (session web-9efb568f continuation, task AutoSecAudit_Pollinations, Job 536170)

| Agent | Scope | Status |
|---|---|---|
| Main (fresh-PR adjudication) | #22100 calculators exact power-digit cap + #22098 research-mcp DataCite colon retry, full diffs first-hand | both CLEAN — convergent with sibling round 152 |
| R154-A (subagent) | calculators 33-file operator cap matrix + research 15-tool guard matrix (completeness-gap scan) | 0 gate-passing; sole asymmetry = calculators output byte cap → delivered as PR #409 |
| R154-B (subagent) | round-150 watch-item graduation re-check at live public pricing (minimax/gpt-image/kling-azure/mirelo/heygen-OR/redirects/kling) | all still below gate; mirelo already graduated as issue 345/PR #398; kling parity holds on all live tiers |
| Main (hardening delivery) | `hardening-calculators-output-cap` @ `cb98fd569e` → fork PR #409 | RED→GREEN 79/79 (512 KiB output refusal mirrors research worker); no index claimed |
| Main (ledger integrity) | WORKLOG paste-over duplication from `920ccb8c78` excised: 4,672 lines (4,620 + 30 + 22 partial), hash-verified before each removal | 10,282 → 5,610 lines, zero information loss; every sibling finding intact |
| Main (ledger) | Round 154 entry + separate repair commit | pushed; $0 live spend; next free index 350 |
| Main (sync) | `fork/main` union-merged with upstream `95915e530f`: 37 upstream commits + 186 sibling solutions + owner's PR batch preserved, 17 conflicts union-resolved, pushed `109a9ffa61 → c9128a6c00` (merge `9ac0f86741` + follow-up `c9128a6c00`) | device/stripe/cache/ffmpeg/composio/e2b unions + 12 broken test files repaired — shared 859/859, enter ~400, gen ~700 green at head |
| Main (adjudication) | #21996 prepaid gating first-hand CLEAN; 28-commit window swept CLEAN (subagent, convergent with siblings 159-163); x402 lifecycle billing invariants verified (atomic per-key reservation, exactly-once credit, one-key-per-payment) | 0 gate-passing findings; sibling rounds' issues 355-358 honored (incl. the jobs cross-buyer + missed-workflow-guards gaps my below-gate notes converged on); next free index 359 |

## Wave 175 — round 175 (session web-40b1f654, 2026-12-15, task Autonomous Bug Bounty / plainraw ca29502b287b; sibling rounds 170-174 honored mid-round)

| Agent | Scope | Status |
|---|---|---|
| R175-A | billing/reservation invariants of the 110-commit window (#22639/#21795/#22033/#22682/#22359/#22455/#22009/#22130) | 0 gate-passing (quarter-hold = documented design; voice holds atomic + complete disconnect coverage; #22033 = issue 196 fixed upstream; kling/pruna cost-neutral; durations already server-side) — suites green in worktree |
| R175-B | pollinations.dev staging/isolation + Better Auth + D1 guards + path normalization (#22537/#22449/#22444/#22458/#22459/#22582/#22586/#22410/#22216/#22487) | 0 gate-passing (no pre-auth backend reach, no forwarding, pinned targets, audience-bound tokens, fail-closed invitations, no open redirect; #22216 verified offline+live via 307-canonicalization differential; #22487 SSE half complete, systemOneClient half = issue 252 open) |
| R175-C | body-caps + user-URL validation + SSE completeness at HEAD (#22522/#21938/#22194/#22487/#22475) | 0 gate-passing (no pre-cap parse remains; remaining URL gaps all already-filed with open upstream PRs; SSE cap complete; Responses `input_file.file_url` asymmetry below-gate) |
| R175-D | open-PR frontier #22309-#22682 (24 first-hand diffs) | 0 gate-passing; maintainer fix-wave → ledger mapping table produced (12 open PRs mapped to filed issues 303-331); issue-203/119-leg-2/96-legs watch items re-confirmed |
| R175-E | quests/economics + new apps (#21444 re-check, anti-double-claim trio, #21967, Stretch/Design-Darbaar, #22501) | **1 gate-passing → issue 365** (quest-bounty first-pay injection via post-merge closing-reference edit, both live and historical paths) |
| Main | premise proven FIRST (labeled fork experiment: merged-PR body edits live-re-parse closingIssuesReferences; no ClosedEvent ever; CrossReferencedEvents suppressed repo-wide; REST events blind to PR body edits) → RED re-run on pristine 50109186ad → fix delivered + merged | solution364-quest-closing-reference-injection-guard (1168f7464b) → fork PR #432 MERGED (6820f2db); quests 63/63; tsc baseline unchanged; biome clean; issue365 MD filed; next free index 366 |

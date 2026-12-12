# Issue #260: `AzurePortWake` Discord Alarm Starvation and Unbounded Pending Queue

- **Severity**: High (Availability / Resource Exhaustion)
- **Target**: `gen.pollinations.ai/src/durable-objects/AzurePortWake.ts`
- **Base Commit**: `4378408` (`origin/main`)
- **Fix Branch**: `solution260-azure-port-wake-alarm-starvation-and-queue-cap` (`81bb100`)
- **PR**: https://github.com/NamanSoni78/pollinationsai/pull/279

## Root Cause
1. `AzurePortWake.enqueueDiscord()` unconditionally called `await storage.setAlarm(Date.now() + 250)` on every incoming Discord interaction, overwriting any already-scheduled alarm. Under bursts arriving faster than every 250ms, the alarm was pushed forward continuously and `alarm()` / `deliverDiscordJobs()` was starved until the burst stopped (potentially expiring interactions past Discord's 14-minute token window).
2. `enqueueDiscord()` placed no cap on pending `discord:*` entries in Durable Object storage, allowing unbounded storage accumulation when a sandbox is slow to wake or unreachable.

## Safe Offline Reproduction
Run an isolated `node --test` harness against `gen.pollinations.ai/src/durable-objects/AzurePortWake.ts`:
- Before patch (RED): A second `enqueueDiscord()` call 15ms later overwrote and delayed the pending alarm; 100 queued jobs were stored with no cap.
- After patch (GREEN): A second `enqueueDiscord()` preserves the existing alarm (`setAlarmCalls === 1`); once 64 pending `discord:*` jobs exist, further enqueues reject with `"Too many pending Discord commands"`.

## Fix
- Checked `(await storage.getAlarm()) === null` before calling `storage.setAlarm(Date.now() + 250)`.
- Added `MAX_PENDING_DISCORD_JOBS = 64` check inside the enqueue transaction.

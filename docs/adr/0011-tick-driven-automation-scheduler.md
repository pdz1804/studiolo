# 0011 — Tick-driven in-process scheduler for automations

- Status: Accepted
- Date: 2026-12-03
- Deciders: Phu Nguyen (owner, via the phase 08 brief); built in phase 08

## Context
Automations (cron, app-event and file triggers) must start agent runs. They run only while Studiolo is open, a missed run executes once on start, and failures retry three times with backoff. Tests must prove all of this without sleeping.

## Decision
- **One clock, one method.** The kernel owns an injectable `clock`. All scheduling state is stored in database rows (`automations.next_run_at`, a retrying attempt's `retry_at`). `AutomationScheduler.tick()` is the only place time passes: a thread calls it every 5 seconds, and tests call it after moving a fake clock.
- **Missed runs.** A cron automation whose `next_run_at` has passed runs once, then moves to the next slot after now. The first tick happens at start-up, so ten missed Sundays run the digest once. Turning an automation on never replays slots missed while it was off.
- **Retries.** An attempt that fails is parked as `retrying` with `retry_at = now + 30 s x 4^(n-1)` (30 s, 2 min, 8 min). "Retry 3 times" means four attempts in all. A missing model is retried; a broken setup (agent off, deleted, bad file) is not.
- **Triggers.** Cron is a small in-repo five-field parser in local time. App events come from the outbox bus, limited to an allow-list that excludes `run.*` and `automation.*` so an automation can never hear itself (the chain guard under Consequences covers longer loops), and `review.drafted` because `library.draft` is the one ungated agent write: an automation on that topic could re-trigger itself through its own drafts. File triggers poll a vault-relative path (hidden folders and temp files ignored); the first look is a baseline, not a change. A trigger that arrives while an attempt is live is skipped.
- **Safety.** Runs use the same tool adapter and approval gate as chat (surface `agent`); nothing here approves. Event and file text reaches the model fenced as untrusted data and the run is tainted. Skill and automation CRUD is owner-only (UI and CLI): an agent never creates a schedule.
- **Skills.** A skill invoked for a run narrows the agent's tools to the actions both grant; it never widens them. Skills are read from disk on every call, so a new folder appears without a restart.

## Options considered
- **APScheduler or croniter**: a new dependency and its own clock and job store, which a fake clock cannot drive. Rejected: about 100 lines cover the needed syntax.
- **`watchfiles` for hot reload and file triggers**: an extra dependency for what polling already gives; nothing in the repo watches files. Rejected.
- **OS-level scheduled tasks**: would run while the app is closed, against the product rule, and differ per OS. Rejected.
- **Sleeping retry loops in a worker**: lose state on restart and cannot be tested without waiting. Rejected.

## Consequences
- Resolution is the 5-second tick; a cron slot fires up to 5 seconds late.
- Retries survive a restart because they are rows, but nothing fires while the app is closed (by design).
- Cron slots are wall-clock times in the machine's IANA zone (`zoneinfo`, found with `tzlocal`), so daylight saving applies. A time the clocks skip (spring forward) fires once, at the first minute after the gap. A time that happens twice (fall back) fires once, on its first pass. Slots are stored with their UTC offset. A zone without daylight saving, such as Asia/Saigon, behaves as before.
- An event caused by an automation's own agent run, even after the owner approves the write, carries `caused_by_run`, and so do the capture events that follow a capture an agent run asked for. The run it would start is refused, and recorded as a failed attempt with the reason, when the same automation is already earlier in its chain or the chain is already four runs long. An event from the owner or a chat is never refused. Approvals that were already pending before this guard existed carry no run, so their events are not traced.

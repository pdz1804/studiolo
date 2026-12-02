# Phase 08 review: Skills + Automations

Branch `worktree-agent-ace1af4cba61862a4`, diff `cd3b77e..94f9532`. Read-only review; no tests were run, findings come from reading the code. Paths below are relative to `backend/src/studiolo/` unless noted.

Verified clean (no finding):
- Agent grants: `agents/runtime.py:67-69` intersects skill grants with agent grants, and `agents/tools.py:195` can only skip, never add. A skill with an empty `allowed_actions` yields no tools.
- Gate: automation runs use the same `_make_tool` adapter on `Surface.AGENT` and never pass `approved=True`. `kernel/approvals.py:28-30` gates every non-READ agent write except `library.draft`, which is the deliberate `gated=False` exception.
- Skill and automation actions are `HUMAN` surfaces only (`modules/skills/actions.py:19`, `modules/automations/actions.py:31`).
- Skill ids reach the filesystem only via `move_to_trash` and `restore_from_trash`, behind `check_skill_name` and the `_inside` resolve check (`agents/skills.py:190`). All other lookups compare listed ids, so there is no traversal. `yaml.safe_load` is used.
- Watch path: `filewatch.check_watch_path` plus the resolve and `is_relative_to` check in `signature` (`modules/automations/filewatch.py:29-32`). Only `stat()` is read, never file contents.
- Backoff of 30 s, 2 min, 8 min and 4 attempts total are correct. Missed cron runs once. The restore-switched-off behaviour is correct.

## CRITICAL

None found.

## IMPORTANT

### I1. A queued attempt orphaned by shutdown or crash blocks its automation permanently
- Evidence:
  - `modules/automations/scheduler.py:99-106`: `stop()` calls `shutdown(cancel_futures=True)`, which drops queued futures, and their DB rows stay `'queued'`.
  - `scheduler.py:89-95`: `start()` only calls `fail_stale`, which closes `'running'` rows (`store.py:220-228`). Nothing re-submits `'queued'` rows.
  - `store.py:14,111-118`: `has_live_run` treats `queued` as live.
  - It is then consulted by `_due_cron` (`scheduler.py:147`), `_due_file` (`:161`), `handle_event` (`:187`) and `run_now` (`actions.py:187`, "already running").
  - A crash between the tick commit and `_submit` (`scheduler.py:122-133`) or between `run_now` commit and the bus relay has the same effect.
  - No test covers a surviving `queued` row.
- Effect: a cron slot is advanced but skipped, and an event or file trigger is silently ignored. The automation never runs again until the owner deletes and recreates it. Run now says "already running" forever.
- Fix: in `start()`, re-submit all `queued` rows (or mark them `failed` with "Studiolo was closed before this started"). Do the same in `tick()` for rows queued longer than N minutes with no worker. Add a test: insert a `queued` row, build a new scheduler, `start()`, and assert it runs or closes.

### I2. Spaced-review reads carry no taint, so web-derived note text bypasses the taint model
- Evidence:
  - `contracts/recall.py:18-26`: `RecallItem` has no `tainted` field.
  - `modules/library/recall_actions.py:94-107` returns `title` and a 160-char `snippet` of any accepted note, including web-captured ones.
  - `agents/tools.py:99-100`: `annotate` taints a run only when a dict has `tainted is True`.
  - `modules/library/search_actions.py:65` and the note contracts do carry it.
  - `spaced-review` then calls `board.tasks.create`, so the approval row reads `tainted=False` and shows no untrusted warning.
- Effect: ADR 0007's invariant (once untrusted content enters, later calls are marked tainted) is broken on the new read path. The approval stays gated, but the owner loses the warning.
- Fix: select `n.tainted` in the `due` query and add `tainted: bool` to `RecallItem`. Add a test: a tainted note appears in `due`, and a later agent write has `tainted=True` on its approval.

### I3. A file trigger re-fires on a stale baseline after an edit or re-enable
- Evidence:
  - `scheduler.py:84,152-164`: `_watched` is keyed by automation id only. It is not reset when `watch_path` changes (`actions.py:100-113`), when the automation is disabled and re-enabled (`:121-135`), or when it is deleted.
  - While disabled, `_due_file` is not called (`scheduler.py:126-127`), so the baseline freezes.
- Effect: changing the path diffs the new path against the old signature, so every file reads as "changed" and the agent runs spuriously. Re-enabling replays whatever changed while it was off, which contradicts the documented "turning it on never replays missed slots" behaviour.
- Fix: `scheduler.reset_watch(auto_id)` (or compare `(watch_path, signature)`) on save, on enable and on delete. Prune `_watched` of ids that are no longer live in `tick`.

### I4. The scheduler tick holds the DB write lock during filesystem walks
- Evidence:
  - `scheduler.py:122-131`: the whole tick, including `_due_file` (`:155`), runs inside `kernel.uow()`, which defaults to a write transaction.
  - `filewatch.py:35`: `sorted(target.rglob("*"))` materialises the full tree before `MAX_FILES` is applied (`:48`) and descends into hidden dirs (`.git`, `node_modules`) before filtering (`:39`).
  - Runs every 5 s per file automation.
- Effect: a large watched folder stalls every writer (captures, approvals, chat) for the length of the walk. The report itself lists this as "polled in full every tick".
- Fix: compute signatures before opening the uow (they only need `auto.watch_path`; read the list in a `write=False` uow first). Walk with `os.scandir`, skip dot-dirs without descending, and stop at `MAX_FILES`. Treat a capped scan explicitly (changes beyond the cap are invisible).

### I5. A disabled automation's already-queued or retrying attempts still run
- Evidence:
  - `scheduler.py:216-236`: `execute` checks `deleted_at` and agent enabled, not `auto.enabled`.
  - `store.py:145-156`: `due_retries` is global and ignores `enabled`.
  - `actions.py:121-135`: `set_enabled(False)` clears only `next_run_at`.
- Effect: "off" is not off; up to three retries (about 10 minutes) and any queued attempt still call the model and propose writes.
- Fix: in `execute`, treat `not auto.enabled` like deleted (non-retryable, "This automation was turned off."), or cancel its live attempts in `set_enabled` and `delete`. Add a test.

## MODERATE

### M1. Event triggers can chain through approved agent writes, with no loop guard
- Evidence:
  - `contracts/automations.py:16-23` allows `task.created` and `task.moved`.
  - `board.tasks.create` has `PROPOSERS` including AGENT (`modules/board/task_actions.py:31`).
  - The owner approves the write, and it executes and emits `task.created` (`task_actions.py:106`), which starts the next run via `handle_event` (`scheduler.py:176-194`).
  - The exclusion list protects only `review.drafted` and `run.*` / `automation.*`. There is no provenance check, per-automation rate limit, or run-origin tag.
- Effect: each hop needs one owner approval, so it is not an unbounded self-loop, but an "on task.created, create a task" automation generates approval spam indefinitely.
- Fix: carry `run_id` or actor in the event payload and ignore events produced by the automation's own agent runs. Alternatively add a per-automation cap (for example max N event runs per hour) with a visible "paused" status.
- Same shape for file triggers: an agent-approved write into the watched folder re-triggers the automation. Exclude vault paths written by that run, or document it.

### M2. Events that arrive while a run is live are dropped silently
- Evidence: `scheduler.py:187-188` (`continue`, no row) and `scheduler.py:161` for files.
- Effect: bulk actions (moving 20 tasks) cause one run, and the history shows nothing about the 19 skipped events.
- Fix: record a `skipped` history line, or coalesce events into the pending run's `trigger_text`.

### M3. Cron time zone and DST are handled as naive wall-clock plus a fixed offset
- Evidence:
  - `kernel/scheduler.py:10-12`: the clock is `datetime.now(UTC).astimezone()`, a fixed-offset tz.
  - `scheduler.py:59-62`: `next_cron_run` strips tzinfo and re-labels the result with today's offset.
  - `cron.py:46-57` has no notion of a nonexistent or ambiguous local time.
- Effect: Asia/Saigon has no DST, so no impact for the owner now. For a DST zone, a slot that falls on the far side of a transition is stored one hour off. A nonexistent spring-forward time is labelled with an offset that does not exist, and a fall-back time can double-fire or skip.
- Fix: use `zoneinfo` (the local zone via `tzlocal`, or an injected one) and `datetime(..., tzinfo=zone)` with `fold`. Add tests for 02:30 on the spring-forward and fall-back days. Otherwise record the limitation in ADR 0010.

### M4. SM-2 lowers ease on a lapse
- Evidence: `modules/library/recall_actions.py:39`: the ease formula is applied for `quality < 3` as well. "forgot" (quality 1) subtracts 0.54 per lapse, so two lapses drop ease from 2.5 to about 1.42.
- Effect: the original SM-2 leaves EF unchanged when q < 3 and only resets reps and interval.
- Fix: update ease only when `quality >= 3`. The existing test (`tests/test_recall.py:15`) asserts "a lapse starts over", so update its expected ease if it checks it.
- Smaller points: interval growth is uncapped (add a maximum such as 365 days). Python `round` is banker's rounding, which is harmless but inconsistent. `ease` and `interval_days` are not clamped on read.

### M5. A stuck "running" attempt when a post-claim step throws outside the try block
- Evidence: `scheduler.py:219-225`: `get_run`, `get_automation`, `agent_enabled` and `_announce` run after `claim_run` commits but outside the try. `_safe_execute` swallows the exception.
- Effect: the row stays `running` and `has_live_run` blocks the automation until the next restart (`fail_stale`).
- Fix: wrap the whole body so any exception reaches `_settle` as non-retryable, or let `tick` also close `running` rows older than a hard timeout.

### M6. Skill file handling gaps
- `agents/skills.py:84-86`: `stat` and `read_text` follow a symlinked `SKILL.md`, so a skill dir can read a file outside the skills dir. This needs write access to the vault, so it is low risk, but a hand-dropped folder is the documented intake. Fix: `if path.is_symlink() or folder.is_symlink(): reject`, or require `path.resolve().is_relative_to(base.resolve())`.
- `agents/skills.py:180`: `shutil.copytree(source, target)` follows symlinks, copying outside content into Yours. Pass `symlinks=True` or skip links.
- `yaml.safe_load` of a 64 KB file allows an alias expansion bomb. Fix: reject `&` and `*` anchors/aliases, or cap the loaded size.
- `agents/skills.py:201`: `os.replace(source, trash/skill_id)` raises `OSError` (a 500) if a same-named folder is already in the trash (hand-created name reuse). Fix: unique-suffix the trash target, or map the error to `CONFLICT`.
- `render_skill_md` (`skills.py:56-62`) rewrites the frontmatter from the manifest (`extra="ignore"`), so hand-added fields (`license`, `metadata`) are lost on the first UI edit. Fix: preserve the unknown keys.
- `agents/skills.py:132-136`: every `find` / `usable` re-reads all skills, including an `rglob` of resources per skill, and `compose` calls it once per attached skill. Fix: a path-only lookup for `find`, with resources listed only for the list view.
- Skills deleted to `skills-trash` can never be purged (`trash-rows.ts`, `canPurge: false`), so they accumulate.

### M7. Frontend nits that can show stale state
- `frontend/src/features/library/recall-bar.tsx:22`: the `["recall", id]` query is not invalidated by the `recall.graded` live event (it is only in `EVENT_TOPICS`, which refreshes agents, threads, skills and automations). A second window shows a stale due date. Fix: add a `recall` refresher on that topic.
- `frontend/src/features/skills/queries.ts`: polls every 5 s indefinitely, including in a background tab. Fix: `refetchIntervalInBackground: false` (the default), or poll only while the Skills tab is mounted.
- `RecallBar` returns `null` on any error, so a failed read is invisible to the owner and to assistive tech. Fix: show a short error line.
- Grading success is announced only via a toast. Confirm the toast container is an `aria-live` region.

## Tests missing for the security items

- A symlinked `SKILL.md`, a symlinked skill folder, and an alias-bomb frontmatter (all must be reported as broken, not read).
- Tainted note in `library.recall.due` leading to a tainted approval row (I2).
- An orphaned `queued` row across a restart (I1).
- A disabled automation with a `retrying` row must not run (I5).
- Editing `watch_path`, and disable then enable, must not fire (I3).
- A file trigger whose watched dir contains a symlink pointing outside the vault: only the in-vault link target stat is visible, and the walk does not enter it.
- Event self-chaining: an automation on `task.created` whose agent creates a task (M1).
- A skill invoked with `allowed_actions: []` yields no tools, and a skill naming an action the agent lacks reports it in `withheld_actions`.
- DST boundary cron tests (M3).
- `check_skill_name` uses `re.match` with `$`, which accepts a trailing newline (`contracts/skills.py:10,19`). It is harmless today (every lookup then fails with NOT_FOUND) but use `fullmatch`, and add a case to `test_ids_can_never_be_paths`.

## Migration 0007

- `storage/migrations/versions/0007_skills_automations.py`: `down_revision = "0006"` is correct and `upgrade()` is fine (CHECK constraints, FKs with `ON DELETE CASCADE`; `PRAGMA foreign_keys=ON` is set in `storage/database.py:58`).
- There is no `downgrade()`, but no migration in the repo defines one (grep finds none), so this matches project convention. Not a finding unless the contract requires reversible migrations.
- `automations.agent_id` and `skill` have no FK (agents and skills live on disk). That is by design and handled at run time.
- No index on `automation_runs(status)`. `has_live_run` and `due_retries` filter by status, which is fine at this scale.



## Fixes

Branch `phase-08-review-fixes`. Each item was written test-first (the test failed before the fix).

| Item | Commit | Test |
|---|---|---|
| I1 orphaned `queued` runs; M5 stuck `running` after a post-claim error | `1b920f5` fix(automations) | `test_automations.py`: `test_a_queued_attempt_orphaned_by_a_restart_runs_on_start`, `test_a_queued_attempt_nobody_holds_is_picked_up_by_the_next_tick`, `test_a_crash_after_the_claim_still_ends_the_attempt_as_failed` |
| I2 `library.recall.due` loses taint | `c20e89b` fix(library) | `test_recall.py::test_a_web_captured_note_stays_tainted_in_the_due_list`; `test_automations.py::test_a_spaced_review_that_reads_a_web_note_asks_with_the_untrusted_warning` |
| I3 stale file baseline | `1b920f5` | `test_changing_the_watched_path_does_not_replay_the_new_folder`, `test_turning_a_file_trigger_back_on_does_not_replay_what_changed_while_off` |
| I4 walk under the write lock; cap while walking; hidden dirs | `1b920f5` | `test_the_file_walk_happens_outside_the_write_transaction`, `test_the_scan_stops_at_the_cap_and_never_enters_hidden_folders` |
| I5 disabled automations still run | `1b920f5` | `test_a_disabled_automation_does_not_run_an_attempt_that_was_already_queued`, `test_a_disabled_automation_does_not_retry` |
| M4 SM-2 lapse keeps ease | `c20e89b` | `test_recall.py::test_sm2_intervals_grow_and_a_lapse_starts_over` |
| M6 skills files: links, copy, trash collision, unknown frontmatter | `83ef838` fix(skills) | `test_skills.py`: `test_symlinked_skill_files_and_folders_are_not_followed`, `test_link_checks_are_applied_even_where_symlinks_cannot_be_made`, `test_a_copied_skill_never_follows_links`, `test_copy_folder_is_told_not_to_follow_links`, `test_deleting_a_skill_whose_name_is_already_in_the_trash_gets_a_free_name`, `test_hand_added_frontmatter_survives_an_edit_and_a_copy` |
| M7 `recall.graded` refresh; RecallBar error and Retry | `b4c223d` fix(frontend) | `recall-bar.test.tsx`: "says so and offers Retry...", "is refreshed by the same refresh the live events trigger" |

Design notes:
- Orphans: a tick resubmits any `queued` row this process has not handed to the pool; `start()` runs a tick, so a restart recovers them. A double hand-off is harmless because `claim_run` is atomic.
- The claim now commits on its own, so an error after it can no longer roll the claim back; the attempt ends `failed` with "The run failed unexpectedly. The details are in the log."
- There is no `skipped` run status (it would need a migration and an API change). An attempt for a switched-off or deleted automation ends as `failed` with "This automation was turned off." (or "...turned off, so the retry was cancelled."), and it does not overwrite the automation's `last_status`.
- Trash collision: the second skill goes to `<name>-2` and its SKILL.md `name` is rewritten to match, so it stays a loadable skill.
- Moving a skill folder to or from the trash retries briefly on PermissionError (a Windows list scan can hold the folder; this made one e2e run flaky). Test: 	est_a_folder_move_briefly_held_by_a_scan_is_retried.
- Two symlink tests skip on machines that cannot create symlinks (this one); the monkeypatched variants cover the same code paths there.

Known limits (out of scope by decision):
- Cron DST handling (M3) is unchanged.
- No event-chain loop guard (M1); each hop needs owner approval.
- Not addressed: M2 (skipped events not recorded), the alias-bomb YAML cap, skills polling, `fullmatch` for skill names, skills-trash purge.
Phu Nguyen — HCMC, VN

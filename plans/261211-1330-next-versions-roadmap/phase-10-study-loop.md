---
title: "v0.10: a study loop that fits a week"
status: pending
priority: P1
---

# v0.10: a study loop that fits a week

Designs: [plans/v0.10.0/design/](../v0.10.0/design/). The pictures use made-up data and are a guide,
not a spec: the rules below win. Only Today has a dark picture; the other screens use the same tokens
and are checked in all four themes.

## Why

The pieces of a daily study habit exist, but they are scattered and date-stamped to different screens:

- Today is a list of sections (week counts, digest, approvals, notes to review, tasks due, drafts).
  It has no single next action, no real weekly goal numbers, and no week strip.
- Review lives at `/library?c=review`, next to the Library, not in its own place. It shows a draft and
  its metadata, but not the stored source beside it, and captures that failed sit in the same list.
- The only way to grade a note is four buttons in a bar inside the note reader. There is no study
  session that hides the note until the owner has tried to remember it, and the bar does not say
  what each grade will do next.
- Drafts have no recall questions, so the question in recall would always be the note title.
- Nothing turns a coding session into a lesson draft without the owner assembling a prompt and
  setup each time.

v0.10 joins these into one loop: Today says what to do now and how the week is going; Inbox is where
drafts and failed captures land; Recall asks the question first, then shows the note and grades it;
a coding session can hand a lesson to Inbox with a copied command and block.

## Rules

- **Show no number that is not computed from the data.** Every count, percentage, date, goal label
  and week-strip value comes from a query or action and has a test on a fake clock. The pictures'
  sample numbers, weekdays, names, "About 12 minutes", "Goal reached on Tuesday" and "3 from Claude
  Code" are not facts: omit a value (or say it is unknown) when no record can supply it.
- **Keyboard grades and accept/reject keys never fire while typing, and grading is impossible
  before reveal.** In Recall: the question card is shown first; `Space` reveals the note; only then
  are `1`-`4` grades active. In Inbox: `R`, `E` and `A` work only on the focused draft when focus is
  not in an input, textarea, select or contenteditable, and never while a dialog waits for an answer.
  Shortcuts ignore modifier combinations. Tests dispatch keys from editable elements and check that
  nothing changes.
- **Works at 800 px and in all four themes** (Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen). No colour is
  written outside tokens. Every screen is checked at 1366 px and 800 px and in every theme, with axe
  contrast checks. Dark pictures exist only for Today; the others are designed from tokens.
- **Keep every current control and fact.** A page may move a control, never drop it. The pull request
  lists each current control and where it went. Old addresses keep working, especially
  `/library?c=review` (including `note=` selection).
- **Questions travel with the draft.** A draft's questions are editable in Inbox, validated on
  `library.draft`, and stored with the note on accept so recall can use them. Notes without
  questions use their title as the recall prompt. There is no paid backfill: opening or upgrading
  never calls a model to make questions for old notes or drafts.
- **Claim marks are verified by code, not by the model's opinion.** The distiller returns a verbatim
  quote with each claim; the server checks that the quote occurs in the stored
  `source_snapshots.content` (exact text, line endings normalized, no fuzzy matching). If it does
  not occur, or the draft has no stored source, the claim is flagged. A model confidence number is
  never accepted, stored or shown as verification.
- **Coding-session lessons never edit the user's agent config.** Settings > Coding agents shows a
  command the owner runs and a copy block the owner pastes into their own coding agent. Nothing is
  captured automatically at the end of a session and the page says so; the block tells the agent to
  leave out secrets (keys, tokens, passwords, personal data). The proof is a real headless Claude
  Code run, using a temporary data folder, that follows the command and block and lands one draft
  in Inbox.
- **No new issues, no paid backfill, no automatic agent writes.** Drafts still wait in Inbox; only
  the owner accepts.

## Weekly goals, defined against PRODUCT.md

`PRODUCT.md` gives five success measures after four weeks of personal use. The Today goal card shows
these, each with its own definition and test; a ratio with no records to divide by reads as unknown,
not 0%, while a count is 0 only when the records truly contain none.

| Today label | PRODUCT.md line | Definition used by `library.week.get` | Goal |
|---|---|---|---|
| Links kept | 10 or more captures per week | `source_snapshots` rows created in the rolling seven local days (submitted links, whether fetched or failed) | 10 |
| Captures accepted | 70% of captures end in an accepted note | Captures submitted in the rolling seven local days that have ended: captures whose draft was accepted ÷ captures that ended as an accepted draft, a rejected draft, or a failed or dismissed capture. Captures still queued, fetching, waiting or with a pending draft have not ended and are left out | 70% |
| Tasks linked to a note | 40% of tasks are linked to a note | Live tasks (`tasks.deleted_at IS NULL`, any column including Done) with at least one live linked note (`task_notes` joined to a note whose `deleted_at IS NULL`) ÷ all live tasks; a current snapshot, not a seven-day window | 40% |
| Notes written by agents | 20% of new notes are written by agents over MCP or the CLI | New live notes in the rolling seven local days whose stored writer is `outside_agent` (`mcp` or `cli-agent`) ÷ all new live notes in that window | 20% |
| Weekly digest | the weekly digest runs 4 out of 4 times | Successful `weekly-digest` automation runs among the four most recent Sunday 20:00 local-time slots that have already passed; a slot with no successful run counts as missed | 4 of 4 |

The week strip on Today uses the same source of truth for past days. It shows only values that can be
computed from stored records today; a proposed value with no backing record is left out.

## Found in the code

Facts read before planning on 2026-12-24. They are the baseline tasks 1 to 12 must preserve or change
deliberately.

| Fact | Where | Consequence |
|---|---|---|
| Today has: local date; This week counts (only Notes accepted and Reviews finished) with loading/error/retry; Weekly digest "Every Sunday at 20:00" with Turn on/On/Off; Waiting for you with per-card approve/deny and batch controls (select each, Select all that can join, Approve selected (n), Deny selected (n), per-result list); Notes to review (reps, tainted tag, due label, title link to `/library?note=`, snippet); Tasks due (ref, priority, due/overdue, title link to `/board?task=`); Drafts waiting (short id, Draft, tainted tag, created time, title link to `/library?c=review&note=`, source URL); first-N-of-total, empty/error/retry states | `frontend/src/features/today/today-page.tsx`, `today-logic.ts`, `approvals-list.tsx`, `digest-turn-on.tsx` | Task 8 keeps every control/fact and batch approvals; it updates destinations to `/inbox` and `/recall` and adds computed goal/strip values |
| Review inbox is at `/library?c=review`: draft list with id/Draft/tainted/date/title/run/source; "Captures that didn't work" with step tag, safe link only for http(s), reason, attempts, Retry, Dismiss, "Set up a drafting model in Settings" for `waiting_for_model`, Show/Hide dismissed, dismissed group with Bring back, focus restored after action; draft detail with id/date/author/title, tainted banner, source URL or "No source page", snapshot id, Run line (loading/error/status/agent/steps/time) or "No agent run recorded", pending-approval status, File into collection select (`Unfiled` + collections), Accept note, Reject, tags, body | `frontend/src/features/review/review-inbox.tsx`, `failed-captures.tsx`, `failed-captures-data.ts` | Task 7 keeps every one of these controls/facts in the three-pane layout; filing location is still the collection select. Only the owner accepts |
| `capture.get` returns capture status metadata (urls, title, status, error, step, attempts, run, draft ids) but **not** the stored page text; `capture.list` returns failed/dismissed captures only | `contracts/capture.py`, `modules/capture/actions.py`, `modules/capture/snapshots.py` | The Inbox source pane needs a human-only read action for a snapshot's stored text; the source is untrusted and is not granted to agents |
| Current recall UI is only a bar inside the note reader: "Next review <date>" or "Not scheduled yet; it is due now.", "How well did you remember it?", four buttons Forgot/Hard/Good/Easy disabled while pending, toast "Next review on <date>", and error text with Retry | `frontend/src/features/library/recall-bar.tsx`, `note-reader.tsx` | Task 6 adds the question-first session while the reader keeps its bar/control; Task 7/8 link to the session |
| `note_recall` stores one schedule per graded note (`note_id`, `ease`, `interval_days`, `reps`, `due_on`, `last_reviewed`); `library.recall.due` lists due notes (graded first, then never graded oldest first) with title, snippet, reps, tainted, writer; `library.recall.grade` is owner-only (UI/CLI), emits `recall.graded`; `library.recall.get` returns the schedule | `modules/library/recall_actions.py`, `contracts/recall.py`, migration `0007_skills_automations.py`, `week_actions.py` | Real grading already exists and weekly reviews are counted from `recall.graded`; recall must not rewrite the note |
| SM-2 math is `QUALITY = {forgot: 1, hard: 3, good: 4, easy: 5}`; a lapse (`quality < 3`) sets `reps = 0, interval = 1` and keeps ease; otherwise ease changes and interval is 1 day for the first repetition, 6 days for the second, then `max(1, round(interval * ease))` | `modules/library/recall_actions.py:31-47` | The picture's "Hard in 2 days / Good in 6 days / Easy in 2 weeks" is made-up and does not match the code. Task 3 returns button previews computed by the backend from the same `next_schedule`, and Task 6 shows them, so Hard and Good can show the same first interval and dates are real |
| `source_snapshots` stores `id`, `url`, `final_url`, `title`, `attribution`, `content` (extracted page text), `sha256`, `status` (queued/fetching/fetched/failed), `error`, `untrusted` (always 1), `run_id`, `created`, `fetched_at`, `failed_step`, `failure_code`, `failed_at`, `attempts`, `dismissed_at`, `distilling`, `caused_by_run`, `waiting_for_budget` | migrations `0002_library.py`, `0003_capture_failures.py`, `0008_automation_causation.py`, `0018_budget_waiting.py`; `modules/capture/snapshots.py` | Claim verification reads the stored `content` of the item's `snapshot_id`; retry from distill/waiting keeps the stored page. There is no stored page for a draft without a snapshot |
| Distiller has exactly one tool, `library_draft(title, body, tags)`, and produces a Markdown note with sections Summary (2-4 sentences), Key ideas (bullets), Milestones (only if steps/dates), Links (up to 8 URLs copied from the page; code strips unverified links) and Quote (one short verbatim quote), plus 2-5 lowercase tags, in the page's language; the page is wrapped as untrusted, the call is tainted by construction, budget is 6 requests / 4 tool calls | `agents/distiller.py`, `system/agents/distiller.yaml`, `backend/tests/test_distiller.py` | Task 4 extends this tool call with 1-3 recall questions; Task 9 adds claim quotes and server-side verification. Existing drafts/notes get no paid backfill |
| `review_items` has `id`, `status`, `title`, `body`, `tags_json`, `source_url`, `snapshot_id`, `run_id`, `author`, `tainted`, `created`, `decided_at`, `note_id` and no questions/claims/collection columns | migration `0002_library.py`; `modules/library/review_actions.py` | Tasks 3 and 9 need additive migrations; accept writes the vault note through the write service and keeps tainted/source metadata |
| `library.draft` input is `DraftInput(title, body, tags <= 20, source_url http(s), snapshot_id, run_id)`; it takes source URL from the snapshot when present, rejects claimed run/snapshot ids that do not match the caller, marks the draft tainted for an untrusted/outside caller, and inserts a pending review row. `library.review.accept` accepts optional `title`, `body`, `tags`, `collection_id`, writes the note, and can return an approval hold; reject sets status rejected. The current review detail has no edit fields; it shows title, tags, body, collection select, Accept note and Reject | `contracts/library.py`, `modules/library/review_actions.py`, `frontend/src/features/review/review-inbox.tsx` | Task 3 adds optional questions to draft/accept/review/recall shapes; Task 4 makes the distiller populate them; Task 7 adds question and draft editing on top of the existing optional accept fields |
| Weekly counts currently return only `notes_accepted` (accepted review items decided in the last 7 days) and `reviews_finished` (events with topic `recall.graded` in the last 7 days); Today displays only those two | `modules/library/week_actions.py`, `contracts/library.py`, `frontend/src/features/today/today-logic.ts` | Task 5 extends the action/contract and tests each of the five PRODUCT.md goal definitions; no goal number is hardcoded in the UI |
| Note writers are classified from stored author: `user` → owner, `agent:*` → app_agent, `mcp` or `cli-agent` → outside_agent, imported hash → import, else unknown; weekly digest is an automation with skill `weekly-digest` and cron `0 20 * * 0`; `automation_runs` records each attempt's queue/running/retry/succeeded/failed status | `storage/note_props.py`, `modules/settings/usage.py`, `features/automations/automation-logic.ts`, `automation_runs` schema | "Notes written by agents" counts `outside_agent` only (MCP/CLI), not the built-in distiller; "digest 4 of 4" counts successful digest automation attempts on the four most recent scheduled Sundays. There is no client-name field, so "3 from Claude Code" is not computable today |
| App routes are `/today`, `/library` (`?c=review` for the inbox, `note=` selected), `/board`, `/chat`, `/agents`, `/automations`, `/trash`, `/settings/*`; sidebar items have no Inbox or Recall entry; `/library?c=review` is currently an address into Library | `frontend/src/app/router.tsx`, `nav-items.ts`, `features/library/library-page.tsx`, `library-search.ts` | Task 2 adds `/inbox` and `/recall` and sidebar entries, redirects or maps the old Library address preserving the selected draft, and leaves sidebar/other pages' redesigns out of scope |
| Version strings live in `package.json`, `backend/pyproject.toml`, `backend/src/studiolo/__init__.py`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml` and `desktop/package.json`; build refuses mismatches; `update-manifest.mjs` validates `^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$`; smoke health check uses `^\d+\.\d+\.\d+`; release notes check uses exact string `docs/releases/v<version>.md`; no repository code sorts or compares app versions (Tauri updater uses the `semver` crate) | `desktop/scripts/build.ps1`, `desktop/scripts/update-manifest.mjs`, `desktop/scripts/smoke.ps1`, `scripts/check-release-notes.mjs`, `desktop/src-tauri/Cargo.lock` | v0.10.0 is the first two-digit minor. Regexes/semver already handle it, but task 12 still tests manifest/update ordering, smoke health and the `v0.10.0.md` path; nothing may assume one-digit minor or lexicographic order |
| Settings > Coding agents shows a searchable client picker, tested marks, three steps (open config file, paste/copy block, check), built from `system.connect.info` with the installed command path and optional `STUDIOLO_HOME`; it only copies text and never edits a client config file | `frontend/src/features/settings/connect-page.tsx`, `agent-clients.ts`, `kernel/system_actions.py` | Task 10 adds a separate coding-session lesson card with a command and copy block, never writes user config, and proves the flow with a real headless Claude Code run on a temporary data folder |
| Flaky browser tests from #231: board drag/keyboard test waits for a response with too tight a timeout while other tests share the board; Xanh lá Board axe contrast occasionally fails then passes on retry | `frontend/e2e/board.spec.ts`, `frontend/e2e/themes.spec.ts` | Task 1 fixes the real waits/contrast and proves repeated runs with retries off; it does not add retries or weaken assertions |

## Out of scope

The pictures show these, but v0.10 does not build them: the combined `Ctrl K` top bar, the cover name
label in the sidebar, merging Automations into Agents, and redesigns of Library, Board, Chat or
Agents. Keep the existing navigation and pages for those areas. Also out of scope: paid backfill of
questions or claim marks for old notes/drafts, automatic end-of-session capture, editing a user's
coding-agent config, and new agent/MCP surfaces for reading snapshot text.

## Done when

- [ ] Issue #231 is fixed: the board journey and Xanh lá Board contrast test pass repeated runs with
  retries off (`frontend/e2e/board.spec.ts`, `frontend/e2e/themes.spec.ts`).
- [ ] `/inbox` and `/recall` are in the sidebar, the old `/library?c=review` address lands in Inbox
  with `note=` selection preserved, and back/forward/nav active states work.
- [ ] Recall sessions ask the question first, reveal on `Space`, grade only after reveal, show
  previews computed by the backend's real SM-2 schedule, fall back to the note title when no
  questions exist, write through `library.recall.grade` without rewriting the note, and keep the
  note reader's recall bar.
- [ ] Distiller writes 1-3 questions in the page language; `library.draft` accepts questions
  optionally; `pnpm answers:check` passes; no upgrade or read calls a model to backfill old data.
- [ ] Questions are editable in Inbox, saved on accept, and survive in the vault/frontmatter and
  recall; notes without them use the title.
- [ ] Inbox has the three panes and keeps every current review-inbox control and fact
  (failed-capture Retry/Dismiss/Bring back/Show dismissed, waiting-for-model Settings link, filing
  collection, pending approval state, tainted banner, run line, source metadata); keyboard
  shortcuts never fire while typing.
- [ ] Claim marks on Inbox are backed by a verbatim quote checked by server code against stored
  `source_snapshots.content`; unverified or missing-source claims are flagged; no confidence number
  is shown as verification.
- [ ] Today shows every item and goal computed from records using the five definitions above, no
  invented number, the week strip only from stored data, and keeps every current Today control and
  fact, including per-card and batch approvals.
- [ ] Settings > Coding agents gives a command and copy block for coding-session lessons, never edits
  the user's config, promises no automatic end-of-session capture, tells the agent to leave out
  secrets, and is proven by a real headless Claude Code run landing a draft in a temporary data
  folder.
- [ ] Docs and README describe Today, Inbox, Recall, questions, verified claims, weekly goal
  definitions and coding-session lessons (`test_docs_settings.py` and docs checks pass).
- [ ] Issue #229 is fixed by one clear path, and the v0.10.0 release includes the installed-app retest
  of the v0.5.0 checks that need no paid model: theme survives a restart, Usage totals match the
  records, and CSV matches the records; all screen checks pass at 1366 px and 800 px in all four
  themes.
- [ ] Phase status, release notes and evidence are recorded on the release task/PR; tag, signed
  updater and installed-app retest complete before `completed`.

## Risks

| Risk | Mitigation |
|---|---|
| Migration for questions/claims breaks an existing v0.9.0 database | Additive nullable/default columns; upgrade test from a v0.9.0 fixture keeps every row; old rows show normal fallback/flag |
| Flaky e2e is hidden by retries again | Run with retries off repeatedly in task 1; wait on persisted DOM/response state, not a fixed timeout |
| Keyboard shortcut grades or accepts accidentally | Only enable grades after reveal; ignore keys from editable elements/modifiers/dialogs; tests dispatch keys in inputs and before reveal and assert no action |
| Made-up picture numbers leak into components | All values come from actions/queries; tests use fake clocks and explicit fixtures; omit unsupported values such as "minutes waiting" or client-name breakdown |
| A model claim looks authoritative when it was wrong | Server verifies exact quote in stored source; missing quote/source is flagged; confidence is not part of the schema or UI |
| Distiller questions add cost or change answers | Keep the existing request/tool budget; questions optional on `library.draft`; run `pnpm answers:check`; no backfill calls |
| Coding-session copy block leaks secrets | The page and block explicitly tell the agent to omit keys/tokens/passwords/personal data; the real headless test uses a temporary data folder and synthetic content; the app never edits user config |
| v0.10.0 breaks a version assumption as the first two-digit minor | Release test covers manifest semver ordering, smoke health regex, exact version equality across six files, and `docs/releases/v0.10.0.md`; no manual version sort exists |
| #229 is left as a vague "unavailable" line | Task 12 chooses one clear path before release: bundle `sqlite-vec` in the sidecar and make About/doctor truthful, or remove the unused dependency and the misleading status line; tests cover the chosen result |
| Installed retest drags in paid model calls | Retest the v0.5.0 checks that need no paid model (theme survives restart, usage totals, CSV), plus the local UI journeys; record exact evidence on the release task/PR |

## Rollback

Each task is one squash commit and can be reverted. Migrations only add nullable/defaulted columns, so
v0.9.0 code keeps working on an upgraded database. Reverting routes restores `/library?c=review` as
the inbox address. Reverting the distiller prompt/claim changes leaves existing drafts and notes
intact; no backfill has run. Pictures are documentation only and add no runtime dependency.

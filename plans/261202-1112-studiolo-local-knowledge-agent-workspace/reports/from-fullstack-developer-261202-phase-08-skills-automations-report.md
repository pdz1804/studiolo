# Phase 08 — Skills + Automations: report

Status: DONE. Branch `worktree-agent-ace1af4cba61862a4`, built on main `cd3b77e`. Nothing pushed.

## What shipped

| Area | Result |
|---|---|
| Skills loader | `agents/skills.py`. Agent Skills format: folder + `SKILL.md`, frontmatter `name`, `description`, `allowed_actions` (the validated manifest grant), Markdown body, optional resources. System in `system/skills/`, Yours in `vault/.studiolo/skills/`, deleted ones in `skills-trash`. |
| Hot reload | Every list reads the disk (same as agent specs), so a dropped folder appears without a restart. Tested on one live app instance; the UI re-reads every 5 s and on `skill.*` events. No `watchfiles`. |
| Grants | Unknown actions are reported on the record (`unavailable_actions`), a broken file shows its error; neither is fatal. |
| Skills reach agents | `agents/runtime.py` (shared by chat and automations). Spec `skills` add instructions to every run. `/name` in chat sends `?skill=`: instructions for that run, tools = agent grants ∩ skill grants (never wider). "Today" comes from the kernel clock. |
| Composer | `/` picker (Yours first, System, `/new-skill`), chip "Using /skill" with Remove, skill-only send ("Use the X skill."). `@` is unchanged and still only picks who answers. |
| Skills tab | list, view, edit, duplicate (resources copied), delete to Trash with Undo, restore from the tab and from Trash (`trash-rows.ts`). Agent builder now attaches skills. |
| Automations | `modules/automations`: cron (own 5-field parser, local time), app events (allow-list), file triggers (polled vault paths). Page `/automations` in the nav: create, edit, on/off, delete to Trash, Run now, per-attempt history (status, last/next run, last error as a sentence). |
| Scheduler | `AutomationScheduler.tick()` on the injected `kernel.clock`; missed cron runs once (also on start); 3 retries = 4 attempts, backoff 30 s / 2 min / 8 min; one live attempt per automation. Details in ADR 0010. |
| Approval gate | Automation runs use the same tool adapter on surface `agent`: writes become approvals (tested end to end). Event/file text is fenced as untrusted and taints the run. |
| Review fixes | recall bar text, skill body sent once, `review.drafted` dropped from triggers (see Concerns), `skills.slug` fallback. |
| Bundled | skills `weekly-digest` (files ONE draft through `library.draft`, so it lands in To review) and `spaced-review`; System agents `digest-clerk` and `review-coach`. |
| Spaced review | SM-2-like schedule in `note_recall`. See the decision below. |
| Migration | `0007_skills_automations` (down_revision `0006`): `note_recall`, `automations`, `automation_runs`. Tests use `head_revision()`. |
| OpenAPI | regenerated with `pnpm export-openapi`; drift check green. |
| Docs | `docs/system-architecture.md` (new section), ADR 0010 + AGENTS.md row, phase 08 and plan table set to completed. |

## Decisions

1. **Loader lives in `agents/`** (next to `specs.py`), because chat and automations are sibling modules that may not import each other. Skill actions are in `modules/skills`.
2. **A skill only narrows.** Attached skills add instructions only; an invoked/automation skill intersects grants. Consequence: `/spaced-review` on the Librarian gets no write tools (the Librarian lacks them). That is the point; the bundled System agents carry the grants the skills need.
3. **Spaced review design (smallest consistent with the PRD):** no new Review list page. `library.recall.due` (agent-readable) feeds the skill, which proposes ONE review task (approval-gated). Grading (`library.recall.grade`) is owner-only (UI/CLI) and sits in the note reader as four buttons (Forgot/Hard/Good/Easy -> SM-2 quality 1/3/4/5). Notes never graded count as due, ordered after graded ones.
4. **Retry meaning:** "retry 3 times" = 4 attempts. Missing model is retried; broken setup (agent off, deleted, bad file) is not.
5. **Scheduler resolution is the 5 s tick;** nothing sleeps, retries are rows, so they survive a restart.
6. **Run now** creates a queued row and emits `automation.run_queued`; the scheduler hears it after commit (the action cannot start work inside its own write transaction). It needs the running app: CLI/MCP report "Automations only run while Studiolo is open." Skill/automation/grade actions are UI+CLI only; a test proves agents and MCP are refused.
7. **Automations got their own nav page** per the brief; the concept prototype has them as a third tab of Agents. Deviation recorded.
8. **Event topics are an allow-list** (`capture.fetched/failed`, `review.accepted`, `task.created/moved`, `recall.graded`); `run.*` and `automation.*` are excluded so an automation cannot hear itself.
9. **Restoring an automation brings it back switched off**, so nothing fires by surprise.
10. **No new dependency** (no croniter, no watchfiles), so no notices row.

## Tests and gates (all green, from the worktree root)

- `pnpm check`: ruff format + check, pyright strict (0 errors), import-linter (2 contracts kept), pytest 409 passed, coverage 94% (gate 80), biome, tsc, vitest (24 files, 144 tests), build, openapi drift: "All checks passed."
- `pnpm design-check`: 0 anti-patterns (4 advisory notes, all in the concept file).
- `pnpm e2e` on lane ports 8795 / 8797 / 8798 / 4195: 38 passed (final run after the review fixes).
- New backend tests: `test_skills.py` (loader, hot reload on one app, broken/unknown grants, save/duplicate/delete/restore, owner-only surfaces, narrowing, `/skill` over HTTP), `test_automations.py` (cron, digest on a fake clock landing as a draft with the vault untouched, missed-run-once incl. start-up, retry/backoff 30/120/480 then give-up, retry that succeeds, approval gating then approve, event fencing, file triggers, run now, on/off/delete/restore, stale attempts closed), `test_recall.py`.
- New e2e (`skills-automations.spec.ts`, in the `capture-e2e` project on the scripted model): grade a note from the Library reader (axe and screenshot); create a skill; drop a folder on disk and see it appear; `/` in chat reaches the model (marker answer + "Followed the skill" step); create an automation, Run now, see the run recorded; Trash restore of both; 390 px no horizontal scroll. axe (wcag2a/aa, 21a/aa) clean on skills, automations and the mobile views.

## Screenshots (`reports/screens-08/`)

`skills-1440`, `automations-1440`, `chat-skill-1440`, `library-recall-1440`, `skills-390`, `automations-390`. Looked at all. Fixed from what I saw (and in review): the recall bar read "due now.. How well" (double period, now one sentence; covered by a vitest and the e2e), the bundled skill/agent pairings sent the skill body twice (an attached skill that is also invoked is now added once; tests count it), digit-leading skill names (now `skill-` prefixed), the long file path overflowed at 390 px (now wraps); axe found the scrollable SKILL.md box unreachable by keyboard (now focusable).

## Concerns

- At 390 px the mobile nav strip scrolls horizontally, so "Automations" is partly off-screen until scrolled (existing strip behaviour; five items no longer fit).
- `review.drafted` is NOT an automation trigger: `library.draft` is the one ungated agent write, so an automation on that topic with a drafting agent could re-trigger itself through its own drafts. `review.accepted` and the others stay.
- The digest relies on the model comparing dates from `created`/`updated` fields; there is no server-side week filter.
- `e2e/library.spec.ts` "a stale edit shows the conflict message" failed once in 15 repeated runs (a strict-locator match when the list snippet refreshes before the assertion); it passed in both full runs and is not touched by this phase.
- A file-trigger path is polled in full every tick (capped at 2000 files).

Phu Nguyen — HCMC, VN

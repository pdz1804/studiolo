# Phase 7B: failed captures in To review (owner decision 2a)

Status: DONE_WITH_CONCERNS (edits outside the ownership list, listed below).

## What shipped

| Area | Change |
|---|---|
| Schema | Migration `0003_capture_failures`: `failed_step`, `failure_code`, `failed_at`, `attempts` (starts at 1), `dismissed_at` on `source_snapshots`. Old failed rows get a neutral reason. |
| Reasons | `modules/capture/failures.py`: catalog of code -> step + plain reason. `CaptureFailureError` raised by `fetch.py` / `extract.py`. Raw detail (httpx text, IPs, provider errors, tracebacks) goes to the server log only. |
| Steps | `fetch`, `extract`, `distill`, `waiting_for_model`. Fetch and extract have separate try blocks. A run that saved a draft is never a failed capture. |
| Actions (ui + cli) | `capture.list` (filter failed/dismissed), `capture.retry`, `capture.dismiss`, `capture.undismiss`. |
| Retry | Conditional `UPDATE ... WHERE status='failed'`: one winner, `attempts++`, one `capture.retried` event; a second call is a no-op. Fetch/extract go back to `queued` and the worker runs the whole fetch again, so the address check runs again. Distill/waiting keep the stored page and clear `run_id` so a restart mid-retry is swept up. |
| Events | `capture.failed` (step, code, reason), `capture.retried`, `capture.dismissed`, `capture.undismissed`. |
| UI | To review: "Drafts to check (n)" and "Captures that didn't work (n)". Row: URL (link only for http/https with `rel="noopener noreferrer"`), step tag, reason, time, attempts, Retry / Dismiss. Settings link on waiting-for-model rows. "Show dismissed" with "Bring back". Retry result announced by the toast live region and tracked by the capture strip. Dismiss uses the existing Undo toast (Ctrl+Z too). Red count in topbar and rail includes failures. |
| Also fixed | Capture strip text overlapped on 390 px (seen in screenshots); wraps now. |

## Verification

- `pnpm check` exit 0 (ruff, pyright 0 errors, import-linter, pytest 93.7 % coverage, biome 0/0, vitest 54, build, OpenAPI drift).
- `pnpm design-check`: 0 anti-patterns.
- `pnpm e2e` on 8785/8787/8788: 17 passed, including loopback failure -> Dismiss -> Undo (keyboard Enter) and distill-fails-once -> Retry -> draft.
- pytest `test_capture_failures.py` (17): each step code/reason, no raw leak, retry attempts/idempotency/events, SSRF re-run on retry (public IP first, loopback second), dismiss/undismiss/list, distiller error-prefix pins.
- Screenshots: `reports/screens-07b/to-review-1440.png`, `to-review-390.png` (both groups; repeated rows are from re-seeding).

## Edits outside the ownership list (minimal, needed)

- Migration `0003`: lanes 6/7A may add their own `0003` -> two Alembic heads at merge. Lead must renumber/merge.
- Tests pinned head `"0002"`: `test_kernel.py`, `test_hardening.py`, `test_migrations_and_cli.py` now use `head_revision()` and a `0099` synthetic migration; `e2e/api-auth.spec.ts` matches `/^\d{4}$/`. Other lanes get the same benefit.
- `frontend/e2e/library.spec.ts`: removed the loopback-capture test (asserted To review count 0, now wrong by design); superseded by `capture-failed.spec.ts`.
- `frontend/src/app/shell.tsx`, `features/library/library-page.tsx`: use `useToReviewCount()`. `app/use-live-events.ts`: three new topics.
- `backend/tests/e2e_server.py`, `frontend/e2e/global-setup.ts`: fail-once model and `/fail-once` fixture.
- `capture-draft.spec.ts` is now serial (shared backend, exact count assertion).

## Notes / unresolved

- Distill failures are classified from the Distiller's error text (agents/** belongs to 7A); a test pins the prefixes.
- Extract retry re-fetches (raw body is not stored).
- `capture.list` is ui/cli only, not agent-exposed.
- Port 4173 is shared with other lanes' e2e runs; I waited for it rather than edit the config.
- Did not flip phase-07 frontmatter.

## Review fixes

| Item | Fix |
|---|---|
| M1 | "Nothing to review" only when neither read errored. `useToReviewCount()` keeps the last known number (query data survives a failed refetch) and returns `null` (badge shows "?") when a read failed before any number was known. The Library rail takes `?? 0` (its prop is a number, not mine). |
| M2 | `CaptureGroup` + `useFocusAfterAction`: after Retry / Dismiss / Bring back, focus goes to the primary button of the row that took its place (or the previous one), else the group heading (`tabIndex=-1`). The failed group stays rendered ("No failed captures.") once the owner has acted, so the heading exists. Buttons use `aria-disabled` instead of `disabled` so focus is not lost mid-request. e2e asserts focus on the heading; vitest asserts next-row then heading. |
| M3 | Confirmed: `ui/toast.tsx` renders `role="status" aria-live="polite"`; all retry results, including "That capture was not waiting to be retried.", go through it. No second status node (it would break `getByRole("status")` in other specs). |
| M4 | New `source_snapshots.distilling` claim (in migration 0003). `resume()` claims it conditionally (`status='fetched' AND distilling=0 AND no draft`) and releases in `finally`; `mark_fetched` takes the claim for the in-process path; `mark_failed` clears it; worker start clears leftovers before the sweep. Test: second claimant refused, resume makes no model call while claimed, works after release, no-op once a draft exists. |
| M5 | `list_failed` is one query (draft ids via correlated `json_group_array`, shared with `get_status`); the 200 cap is gone; output has `total`; the count uses `total`. Test counts statements. |
| L1 | `tls_failed`: "The site's secure connection could not be set up." (SSLError anywhere in the cause chain). Test. |
| Browser | New e2e: fetch failure (`/flaky` answers 503 once) -> Retry -> full fetch again -> draft, focus on heading. |
| Merge | `git merge main` was clean. Main did not yet contain the 7C kernel/api changes beyond `api/static.py`. OpenAPI regenerated; migration stays `0003` / down `0002`. |

Gates after merge: `pnpm check` exit 0, `pnpm design-check` 0 anti-patterns, `pnpm e2e` 18 passed on 8785/8787/8788.

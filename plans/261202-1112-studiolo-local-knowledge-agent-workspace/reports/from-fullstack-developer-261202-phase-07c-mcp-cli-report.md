# Phase 07C report: MCP server and CLI over the Action Registry

## Shipped
- `backend/src/studiolo/mcp/server.py`: lowlevel `mcp` SDK server (installed `mcp` 2.3.0, `mcp_types`). Tools generated from `registry.for_surface(MCP)`; input schema = `input_model.model_json_schema()`, output schema only for reads. Every call goes through `invoke(surface=MCP)`. Resources `studiolo://note/<id>` (list, template, read) built on `library.notes.list/get`.
- `mcp/http.py`: Streamable HTTP, 127.0.0.1 only, bearer-token ASGI guard (401) + SDK DNS-rebinding settings (Origin 403, Host 421).
- `cli/commands.py` (registered in `cli/main.py`, `serve` untouched): `studiolo mcp [--http --port]`, `note add|list|search`, `approvals list|approve|reject`, `--json`. `capture` already existed.
- `docs/mcp.md`, README section "Use Studiolo from Claude Code / Codex".
- Tests: `tests/test_mcp.py`, `tests/test_cli_commands.py` (in-process SDK client, real stdio subprocess, HTTP guards, CliRunner).

## Decisions the controller must know
1. Kernel gate only holds writes for `Surface.AGENT` or tainted callers. MCP callers are therefore created with `tainted=True` (outside agent = untrusted). Result: writes become pending approvals; approving replays with the stored surface=mcp. Kernel untouched.
2. `api` and `mcp` are siblings in import-linter, so mcp cannot import `api.security`. The token/Origin guard in `mcp/http.py` is a small separate copy; the token itself is minted by the cli via `api.security.new_token/write_token_file` (file `mcp.token` in the data dir, deleted on exit).
3. Migration lock: `Kernel.__init__` already migrates under `migration_lock`, so `studiolo mcp` just opens a Kernel; no extra code.
4. `mcp` added to `backend/pyproject.toml` dependencies (+ `uv.lock`), a file outside my ownership list but required.

## Surface tuple edits (merge notes; nothing else touched in these files)
- `modules/library/note_actions.py`, `collection_actions.py`, `search_actions.py`: `READERS` gains `Surface.MCP` (notes list/get, tags, collections list, search.query). `library.notes.create`: `HUMAN | {Surface.MCP}`.
- `modules/capture/actions.py`: `capture.submit` and `capture.get` gain MCP.
- `modules/library/review_actions.py`: `library.draft` surfaces = `{AGENT, MCP}` (ungated staging write: review inbox only).

## Board
`test_board_cards_are_gated_and_movable_once_board_actions_exist` skips now. After Board merge, expose create/move on `mcp` with names containing "board" + "create"/"move"; the test fills required move fields from the schema (first enum value or "todo") and may need a payload tweak.

## Gates
ruff format/check, pyright (0 errors), lint-imports kept. pytest: see final status in message. `pnpm check` not run (frontend untouched; node_modules access blocked by hook in this sandbox).

## Notes
- `note add --title "  "` (whitespace) succeeds today: library validation quirk, not changed.
- stdio subprocess test costs ~16 s (cold imports).
- HTTP e2e over a real socket is not tested; guards are tested through ASGI with the session manager running.

## Review fixes
Merged `main` first (clean, no conflicts).

- **H1** Gate by surface: `OUTSIDE_SURFACES = {AGENT, MCP}` in `contracts/permissions.py`, `CallerContext.outside_principal`, and `needs_approval` uses `outside_principal or tainted`. MCP caller is now `tainted=False`. `library.notes.create` records `author = caller actor` for outside principals (humans stay `"user"`) and stores `tainted = outside_principal or tainted`. ADR 0007 gets one paragraph. One extra one-expression change outside the surface tuples: `library.draft` stores `tainted = tainted or outside_principal` so MCP drafts stay untrusted.
- **M1** `library.notes.get` raises NOT_FOUND for trashed notes when the caller is an outside principal (the `studiolo://note/` resource goes through it); human surfaces unchanged.
- **M2** `capture.get` already had `untrusted`. To avoid an OpenAPI/frontend-client drift (backend-only lane) the flag is surfaced at the MCP layer: any result with `tainted`/`untrusted` true gets an "Untrusted content" text block first, and tainted note resources get a leading notice. No contract field added.
- **M3** New `kernel/transport_security.py` (`new_token`, `write_token_file`, `allowed_origins`, `allowed_hosts`, case-insensitive `bearer_matches`). `api/security.py`, `mcp/http.py` and `cli/commands.py` use it (api.security re-exports for existing imports). Layer contracts kept.
- **M4** Token file is `mcp-<port>.token`, written by an `on_bound` callback after the socket is bound, removed on exit only if its content is still our token.
- **M5** `library.draft` already derives `run_id`/`snapshot_id` from context and refuses a mismatching client claim, now for MCP too (it was in the shared surface set); test added.
- **L1** `build_server` raises if an exposed action name is not a valid MCP tool name (test). **L4** private-IP `capture.submit` over MCP is held, then fails with "that address is not allowed" after approval (test). **L5** documented in `docs/mcp.md`. **L6** phantom board test replaced by `@pytest.mark.needs_board` + `@pytest.mark.skip(reason=...)`; marker registered in `pyproject.toml` (controller removes the skip after Board merge).
- Tests added: untainted MCP write held, approved note keeps author=mcp + tainted, trashed-note refusal (tool, resource, agent), untrusted notice, draft forged snapshot, bearer edge cases (no token, no scheme, lowercase scheme), port-taken publishes no token, per-port token file removal.

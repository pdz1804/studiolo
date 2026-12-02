# Codex decision (gpt-6.1-sol via Orca), 2026-12-02 22:50

Request: `codex-decision-request-261202-2245.md`. Worker: Codex `gpt-6.1-sol`, read-only, Orca run `run_22422c872d3f`.

| Item | Decision | Why (short) |
|---|---|---|
| D1 private claude.ai preview links | **b: remove from HEAD in a forward commit**; history stays intact | The sweep found no secrets or personal data; links only 404 for outsiders; no hash rewrite needed |
| D2 desktop shell (ADR 0010) | **A: Tauri 2 + pinned PyInstaller one-folder sidecar** | Reuses WebView2 (no second browser next to a large Python bundle); small Rust launcher can own a Windows Job Object; signed updater + single-instance plugins; Rust/MSVC/WebView2 already installed |

D1 applied: plan.md → `[PRD source](artifacts/studiolo-prd.html)`; phase-02 links → in-repo concept files; comparison page buttons → `../studiolo-app.html`, `../v3-espresso-atelier-not-chosen.html`.

D2 must-haves (passed to lane 9A):
- **Process tree:**
  - Use a Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
  - The shell holds the only handle, and it is non-inheritable.
  - Launch the backend `CREATE_SUSPENDED`, assign it to the job, then resume. If assignment fails, terminate the backend.
  - No breakaway is allowed.
  - Graceful shutdown is bounded in time.
  - The updater runs outside the job.
- **Update manifest:** platform jobs upload immutable assets; a single finalizer validates the full platform matrix and publishes one merged `latest.json`; reject missing/duplicate/mismatched entries; ship shell + SPA + the whole one-folder tree (incl. `_internal`) as one release; updater key + Authenticode signing are owner-provided.
- **Version pinning:** one release version + revision + protocol version; per-target clean sidecar build; file-hash manifest verified before launch; authenticated readiness handshake; refuse stale/mismatched/unexpected servers with a clear message.
- **Single instance:** register the plugin first, before Python starts; a second launch focuses the existing window.
- **CSP:**
  - The loopback backend sends a restrictive CSP header: self-hosted scripts and styles only, plus same-origin API and SSE.
  - Block external scripts, frames and objects.
  - Keep Tauri capabilities to the minimum, with no remote shell, filesystem or process IPC.
  - Keep the existing loopback, token, cookie and Host/Origin checks.

Risks to test:
- **Fresh machine:** a clean Windows profile without any dev tools or WebView2 preinstalled. Measure size, startup time and idle memory, and do an independent fresh-machine install.
- **Process cleanup:** close, crash and forced kill of the shell; backend crash; nested child processes; double launch.
- **Upgrades:** N-1 → N with a stale or mismatched sidecar or a reused port; Unicode and spaced install paths.
- **Update failures:** a missing platform entry, a bad signature, an interrupted update; the vault must stay usable.
- **Platform differences:** Linux parent-death cleanup; CSP working with SSE.

# Code review: lane 9A, desktop shell (2026-12-02 23:11)

Branch `worktree-agent-ab04eebf70a6956f8` @ 5bc686b (base 98d4a26).

Checks run by the reviewer:
- cargo test: 10/10 pass.
- clippy: clean.
- backend touched tests: 11/11 pass.
- impeccable on the splash: 0 findings.

All nine Codex must-haves are verified with file:line evidence: job object, version pinning, single instance, CSP, minimal capabilities, token handling, finalizer, workflow and splash tokens. Nothing critical was found.

| ID | Sev | Finding | Fix sent |
|---|---|---|---|
| H1 | High | `target=_blank` / `window.open` links bypass the nav guard | Deny new windows; open http(s) in the system browser from Rust |
| M1 | Med | Hash pin reads as tamper-proof; the sidecar build falls back to an "unknown" revision | Document it as a consistency check; throw when the revision is missing |
| M2 | Med | Startup error eval can run before the splash DOM exists | Make it load-order safe, plus a timeout text |
| M3 | Med | `rust-toolchain@master` is a mutable ref | `@stable` + explicit toolchain |
| M4 | Med | `-Release` build accepts placeholder updater key/endpoint | Fail the build |
| M5 | Med | `latest.json` write is not atomic | Temp file + rename, URL/signature checks |
| L1–L8 | Low | Junction walk, fail-fast probe, CSP comment, handle leak, font, smoke cookie check, AGENTS.md ADR row | All sent |

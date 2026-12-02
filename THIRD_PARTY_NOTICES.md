# Third-party notices

Studiolo intends to ship under the MIT license (see `docs/adr/0009-mit-license.md`). This repository vendors the third-party material below. Each item keeps its own license.

| Component | Path | License | Source |
|---|---|---|---|
| impeccable design skill, agents and launcher (v0.1.34) | `.claude/skills/impeccable/`, `.claude/agents/impeccable-*.md` | Apache-2.0 | https://github.com/pbakaus/impeccable |

The impeccable engine binary is not vendored. It downloads to the user's home folder on first run.

When you add a dependency that is copied into the repo (not installed by a package manager), add a row here in the same PR.

# 0004 — A Markdown vault for notes, SQLite for the rest, one write service

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Earlier attempts died on Docker multi-database setups. Agents should be able to read knowledge as plain files.

## Decision
- Accepted notes are Markdown with canonical frontmatter (a stable UUID) in the vault.
- Tasks, chats, runs, the index and embeddings live in one SQLite file.
- All writes go through one write service: temp file then atomic rename; a SQLite transaction plus an outbox; origin markers so the file watcher ignores self-writes.
- `reindex` and `repair` are deterministic.

## Options considered
- MongoDB / Neo4j / Postgres
- SQLite only, with no files

## Consequences
No infrastructure. The vault works with git and Obsidian.

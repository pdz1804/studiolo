# 0006 — Agents and skills in two tiers, invoked with @ and /

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Users must be able to create their own agents and skills, while the app ships defaults.

## Decision
- Agents are pydantic-ai Agent Specs (YAML) and skills are SKILL.md folders (the Agent Skills format).
- System ones ship in `system/` and update with the app. Yours live in `vault/.studiolo/{agents,skills}`.
- A validated manifest grants the actions an agent or skill may call.
- `@` opens an agent picker and `/` opens a skill picker, in Chat, task comments, note margins and Ctrl K.
- The trigger chooses who or what starts; the model still decides intent.

## Options considered
- A custom DSL
- Agents as code only

## Consequences
One format for both tiers. A system agent can be duplicated and edited.

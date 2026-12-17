# 0013 — Automatic memory approval

- Status: Proposed by Codex
- Date: 2026-12-17
- Decider: Phu Nguyen (owner)
- Supersedes: ADR 0007's outside-principal approval rule for `memory.propose` only

## Context

The owner can choose whether the assistant asks before remembering a fact. File names and contents can come from outside the chat, and a stored fact reaches future turns across chats.

## Decision

The approval gate allows `memory.propose` to save immediately when the owner has turned off **Ask before remembering** and the invocation comes from an untainted chat run whose chat has never had a file. The gate checks the conditions in the write transaction. Attaching a file permanently marks the chat as requiring memory approval, including after removal during a turn or before a later turn. A tainted run, a chat with attachment history, or any other kind of agent run requires approval.

Migration 0013 marks every existing chat as requiring approval because the previous schema discarded attachment history on removal. New chats begin eligible, and an attachment insert marks their history in the same transaction.

The registry exposes `memory.propose` only to agents. MCP invocation remains subject to the surface check and can never use the automatic approval exception. The owner can manage facts and the setting through the UI and CLI.

## Options considered

- Always ask before remembering a fact.
- Honor the owner's setting for every agent run, including those that received outside content.

## Consequences

The default is to ask. The owner can opt into immediate saves in eligible chats and can edit or forget facts from memory.

Forgetting clears related approval inputs and results and scrubs cached memory results. The idempotency keys retain a tombstone that prevents a retry from recreating forgotten memory. Forgetting all facts also denies pending memory proposals and clears their payloads. Audit records retain the action and decision.

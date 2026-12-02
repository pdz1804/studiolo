# 0008 — Every vector records its model

- Status: Accepted
- Date: 2026-12-02
- Deciders: Phu Nguyen (owner); reviewed with Codex

## Context
Vectors from different embedding models are not comparable, and mixing them fails silently.

## Decision
Every chunk stores `embedding_model_id`, `dim` and `normalization` from migration 1. Changing the model triggers a background re-embed. Search refuses to mix models.

## Options considered
- One implicit model

## Consequences
Correct search results after a model change.

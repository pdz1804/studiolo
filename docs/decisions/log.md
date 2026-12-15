# Decision log

Calls made by an agent (the lead or a reviewer) instead of the owner. They hold until the owner
changes one; each row says where to look.

| Date | Decision | Why | Decided by | Where |
|---|---|---|---|---|
| 2026-12-15 | Chat answers render Markdown (GitHub tables, task lists), with no raw HTML | A model's HTML could run in the app; Markdown covers what answers need | Lead | #31 |
| 2026-12-15 | A picture in an answer shows as a link and never loads | Loading it would tell a remote server when the owner reads the answer | Reviewer, applied by lead | #31 |
| 2026-12-15 | A single line break in an answer stays a line break | Models write addresses and short lists that way | Lead | #31 |
| 2026-12-15 | The low OpenSSF scores of 17 small Markdown packages are excused until 2027-03-15, at any score | They are about the packages' repository setup, not a known vulnerability; renewing forces a fresh look | Lead (a reviewer asked for a score floor) | #31, `.pdz/config.json` |
| 2026-12-15 | OpenAI chat uses the Responses API with `store: false` | Shows the model's thinking; a local-first app keeps no chats on OpenAI | Lead | #32 |
| 2026-12-15 | Only chat asks a model for its thinking | Test connection has a tiny token cap; nobody watches automations live | Lead, after a reviewer must-fix | #32 |
| 2026-12-15 | An Anthropic model with `max_tokens` below 4,096 is not asked to think | Leaves room for the low budget and as much again for the answer; adaptive models get no such guarantee, revisit if answers get cut off | Lead | #32 |
| 2026-12-15 | When a provider refuses thinking for a profile, the app stops asking until a restart, or a profile or key change made in the app | Saves a failed request per turn; only remembered once the plain retry worked. `studiolo set-key` runs in its own process and cannot clear it | Reviewer, applied by lead | #32 |
| 2026-12-15 | A stream counts as answered when the provider accepts it, not at its first event | The first 400 was already a real thinking refusal, so remembering it is still true; counting at the first event would mean wrapping the stream | Lead | #32 |
| 2026-12-15 | A tool result is kept whole up to 1,000,000 characters, then cut with a marker | Enough for any page or file a tool reads; keeps the database small | Lead | #32 |

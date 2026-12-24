---
id: "0001"
title: "Cost, context window and auto-compact"
status: accepted
version: "1.3"
created: 2026-12-17
updated: 2026-12-24
target_release: "v0.4.0 (compaction), v0.5.0 (cost, context meter, usage page)"
---

# Cost, context window and auto-compact

## Who and what problem

The owner pays their own model provider. Today Studiolo shows no sign of what a chat or a week costs, or how full a chat is. Long chats get slower and dearer without any visible reason.

## Three questions the screens answer

| Question | When it is asked | Where |
|---|---|---|
| Is this chat getting heavy? | while typing | a small ring beside Send; details on hover or focus |
| What did this cost? | after an answer | the ring's hover card; each answer on hover |
| Where does my money go? | now and then | Settings › Usage & budget |

## Stories

| # | As the owner I want to | Done when | Release |
|---|---|---|---|
| 1 | see how full the chat's context is, only when I look | a small ring beside Send fills toward the compaction point; hover, focus or tap shows tokens, this chat's cost and the model; no other numbers on screen | v0.5 |
| 2 | see what this chat has cost | in the same hover card; includes its summaries and equals the sum of its runs | v0.5 |
| 3 | see what one answer cost | hover or focus an answer: model, tokens in, cached, out, cost | v0.5 |
| 4 | never manage context myself | long chats compact automatically; no button, switch or threshold; nothing is deleted from the screen | v0.4 (#58) |
| 5 | keep chatting even when a chat is very long | if the next message would not fit, Studiolo compacts first and then answers; no "context too long" error reaches me | v0.4 (#58) |
| 6 | check what was remembered of the older part | the hover card opens the summary | v0.5 |
| 7 | see cost by day, week, month and year | a period switch; totals equal a SQL sum over runs, grouped by local time | v0.5 |
| 8 | see what spent it | split by kind of work (chat, automation, capture, summary) and by model; the dearest chats listed | v0.5 |
| 9 | set a budget | monthly, in money or tokens; warns at 80%; at 100% a chat send asks first and unattended work waits ("At 100% of the budget"); a streaming answer always finishes | v0.5 |
| 10 | price a model Studiolo doesn't know, or one at a custom address | input, cached and output price and window size on the profile | v0.5 |
| 11 | export my usage | CSV of runs: time, kind, model, tokens, cost | v0.5 |

## Rules for showing money

- Every amount is labelled an estimate. The provider's bill is the truth.
- A run is priced when it finishes, and the amount and price-data version are stored. Past amounts never move.
- Unknown is never $0: "price unknown" (with a link to set it), "local, no charge" for Ollama, "before cost tracking" for old runs. Totals say how many runs they leave out.
- A money budget cannot count unknown amounts, so it says so and the token limit still applies.
- Ollama and an address on this computer (loopback: `localhost`, `127.0.0.0/8`, `::1`) read "local, no charge", even if a price is typed on the profile. Any other custom address is "price unknown" unless the owner typed a price on that profile; it applies to that address, not to every model with the same name.
- Currency is US dollars, the currency providers bill in.

## At 100% of the budget

- A chat send asks: "Send this one" or "Allow until the end of the month".
- Automations wait. A web capture saves the raw page, marked "waiting for budget". Both catch up when the month is allowed, or next month.
- The compaction summary always runs, and counts.
- "Allow until the end of the month" is also a switch in Settings › Usage & budget. The month follows local time and the switch resets itself.
- A streaming answer always finishes.

## Auto-compact

Fully automatic. Studiolo decides; the owner sets nothing.

- **Normally, in the background:** after an answer, when the context passes 70% of the model's window or 100,000 tokens, whichever is smaller.
- **As a guard, before sending:** if the next request would not fit the window, compact first and show "Tidying up this chat…".
- **When the window is unknown** (Ollama, custom and OpenAI-compatible addresses, a model `genai-prices` doesn't know): assume 8,192 tokens and compact at the same 70%. Ollama is told to use that window. A window size typed on the profile (v0.5, optional) replaces it.
- **If the provider still answers "context too long":** compact and send once more; if it refuses again, send without the oldest whole turns.
- **If summarising fails:** send without the oldest whole turns and try the summary again next turn. The screen keeps every message.
- Never cuts while a question waits, or between a tool call and its result.
- Untrusted stays untrusted: a summary of a tainted chat leaves the chat tainted.

## What to record (new)

Per run: the profile's provider, model id, cached input read, cached input written, reasoning tokens, last request's input tokens, cost (empty when unknown), price-data version.

## Constraints

- At a provider's own address, prices and window sizes come from `genai-prices`, already shipped inside the installer. No network call is needed. New prices arrive with app releases.
- At a custom address, on Ollama or on an OpenAI-compatible server, the shipped price and window size are never used: a model name says nothing about what that server runs.
- pydantic-ai already fills `cost` per request and per run; do not build a second price calculation.

## Not in scope

- What outside coding agents spend when they use Studiolo through the v0.7 bridge.
- Currency conversion, invoices, matching the provider's bill.

## Assumptions

| Assumption | Why |
|---|---|
| Money is now shown | The request of 2026-12-17 replaces the v0.5 line "it doesn't show money"; stored per-run estimates answer its reason |
| 100,000-token cap | Keeps a turn on a 400,000-token model cheap; fixed, not a setting |
| An unknown window is 8,192 tokens | Small enough for most local models; compacting early is cheaper than losing text |

## Open for the owner

Nothing.

## Changes

- 1.0 (2026-12-17): first version.
- 1.1 (2026-12-17): cost and context show only on hover; compaction is fully automatic (owner).
- 1.2 (2026-12-17): no shipped price or window size at a custom address or on Ollama; a rule for an unknown window; what happens at 100% of the budget.
- 1.3 (2026-12-24): the Usage page is now Settings › Usage & budget.

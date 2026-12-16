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
| 2026-12-15 | The thinking box says "Thought for N seconds" only when the model sent a thinking part (even an empty one); otherwise "Used N tools", or no box without tools | Never invent thinking; a provider's summary may be empty | Builder | #34 |
| 2026-12-15 | The clock starts when the owner sends, never shows below 1 second, and the box folds when answer text appears unless the owner opened it | The first thinking piece can take 7 seconds; the owner must see work at once | Builder | #34 |
| 2026-12-15 | Tool rows sit inside the thinking box and show a plain name, the tool id and a short result taken from the result's shape (error text, "found N hits", a title, or the first line) | Matches the chosen design; no guessing at meaning | Builder | #34 |
| 2026-12-15 | A saved answer shows its tool rows from the stored run but no thinking, which is not stored | Held writes keep their Approve and Deny buttons after a reload; costs one cached `runs.get` per answer | Builder | #34 |
| 2026-12-15 | The old "Show the steps behind this answer" list is removed; a followed skill shows as a small row | The tool rows replace it | Builder | #34 |
| 2026-12-15 | "Open full result" is left out until the side panel exists | No button that does nothing | Builder | #34 |
| 2026-12-15 | A stored run gives each result to the call with the same call id; only a run saved before ids were kept falls back to the first call of that tool still waiting | Parallel calls finish in any order, so the order of steps cannot say which result is whose; the id is kept in a new nullable `run_steps.call_id` column | Builder | #34 |
| 2026-12-15 | A result that is cut short or is not plain text reads as "done" (or its error, found up front); the line marking web content is ignored when reading it | Raw JSON in the row is noise, and a tainted error must still show as an error | Builder | #34 |
| 2026-12-15 | A tool the turn ended without shows "did not finish" with no spinner | A stopped turn must not look like it is still working | Builder | #34 |
| 2026-12-15 | The box stays open while a tool is still running after the answer began, and folds when it ends unless the owner chose | The owner sees the tool that is still going; the fold stays automatic | Builder | #34 |
| 2026-12-15 | A stopped turn with nothing inside (no thinking text, no tools) has no Show toggle | A toggle that opens an empty body is a dead control | Builder | #34 |
| 2026-12-15 | Stop before any reply exists shows "Stopped after N seconds" and a note until the next message is sent | Nothing else on screen says the turn was stopped; the note goes when the next turn starts | Builder | #34 |
| 2026-12-15 | After Stop the message box takes focus; a hidden status line says Working, Stopped or Answered, never the streamed words | Keyboard and screen reader users keep their place without a chatty log | Builder | #34 |
| 2026-12-15 | Labels exist only for actions an agent can call, and a backend test keeps the two lists equal | A label for an action nobody can call is dead text; a new agent tool must not ship unlabelled | Builder | #34 |
| 2026-12-15 | A finished run is fetched once per page load (`staleTime` is infinite); deciding a held write refreshes it by key | A finished run never changes, so remounting a message must not refetch it | Builder | #34 |
| 2026-12-15 | `call_id` is nullable and is not back-filled | Old steps never recorded it and cannot be recovered; the order fallback is the best guess for them | Builder | #34 |
| 2026-12-15 | The browser-test log skips a reset only when the `asyncio` logger reports a `ConnectionResetError` | A match on the Windows error text also hid a provider connection reset, a real failure | Builder | #34 |
| 2026-12-15 | A failed turn sets the hidden status line to Failed | It stayed on Working, which told a screen reader user the turn was still going | Builder | #34 |
| 2026-12-15 | Remember the workspace panel app-wide in local storage; fetch one full result on demand under a distinct run-query key | The panel preference follows the owner across chats, and a full payload must not replace the cached small run summary | Builder | Task D |
| 2026-12-16 | Asking the owner is a chat-only runtime tool (`ask_user`), not a registry action, so it has no `system/tools.yaml` guide and no finder test questions; automations never get it and the tool finder never hides or ranks it | AGENTS.md rule 4 guards the choice of tools by meaning. This tool is always shown, so the 95% test could not measure it; it grants no authority and has no surface of its own; an automation has nobody to answer | Builder | Asking back |
| 2026-12-16 | A message typed in the message box while a question waits is refused, and the box is held until the question is answered | The model history ends with the unanswered call and a provider refuses a new message after that; the card always has a field to type an answer, so there is still a way to type | Builder | Asking back |
| 2026-12-16 | A second question asked in the same step is refused with a plain error the model reads; a thread has one waiting question at a time | One question at a time; the model asks again after it has the first answer | Builder | Asking back |
| 2026-12-16 | The run that asked ends as succeeded and its message is saved (with any words the model wrote first); the answer starts a new run and a new message | The asking turn must show the card after a restart, and a finished run keeps one meaning for the run log | Builder | Asking back |
| 2026-12-16 | A question stays open until the run that used the answer has been saved | A stopped or failed run then leaves the question answerable again instead of losing it | Builder | Asking back |
| 2026-12-16 | Every question has a "You decide" button as well as the typed field | The approved design shows it; the owner can leave a choice to the assistant | Builder | Asking back |
| 2026-12-16 | The answer is sent as a chat turn that carries the answer and no message; the browser's placeholder message for it is not shown | Reuses the one streaming endpoint, so the resumed run streams live like any answer | Builder | Asking back |
| 2026-12-16 | A chat agent that has no tools is not given the question tool | Some local models refuse any request that lists a tool; they keep answering as before and never ask | Builder | Asking back |

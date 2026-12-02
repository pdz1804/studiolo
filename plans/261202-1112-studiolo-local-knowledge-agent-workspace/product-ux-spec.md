# Studiolo product and UX spec (v2, shared by every visual direction)

Written 2026-12-02 after the owner's feedback: "need a way to view all the information", "Library looks bad", and "view, edit and remove on all items". Both direction concepts (02 Vở Ô Li, 07 Espresso Atelier) implement this spec identically. Only the skin differs.

## 1. One item model everywhere

Every object is an **item**: a note, task, agent, skill, automation, chat thread or collection.

| Every item has | How you reach it |
|---|---|
| **View all** | Click the item to open the **detail panel**. It shows every field, its relations (linked tasks and notes, cited by), its history, and created/updated times. Nothing is hidden behind hover. |
| **Edit** | Choose **Edit** in the panel. A form appears in place with every editable field. Save or Cancel. |
| **Delete** | Choose **Delete**, then confirm inline. The item moves to **Trash** and a toast offers **Undo** for 8 s. Trash can restore an item or delete it forever. |
| **Duplicate** | For agents, skills, automations and tasks. |
| Protection | System agents and skills cannot be deleted or edited. They can be duplicated into Yours, or turned off. |

## 2. CRUD matrix

| Item | Create | View (panel) | Edit | Delete | Extra |
|---|---|---|---|---|---|
| Note | Capture a link · New note | Note / Details / History tabs | Title, collection, tags, summary, key ideas, milestones, quote | → Trash | Accept/Reject a draft, restore a version, link a task |
| Collection | + New collection | Note count and description | Rename and describe | Notes move to "Unfiled" → Trash | Filter the library by it |
| Task | + in any column · New task · Ctrl K | All fields, checklist, linked notes, comments, agent run | Title, description, column, priority, due, owner, checklist, links | → Trash | Drag or Alt+←→, approvals, duplicate |
| Chat thread | New chat | Messages, run steps per answer | Rename | → Trash | `@agent` and `/skill` in the composer, streamed answers |
| Agent | New agent · duplicate | Description, profile, skills, grants, triggers, recent runs, spec YAML | Yours: all fields. System: read-only | Yours → Trash | Turn on/off, test run |
| Skill | New skill · duplicate | When to use, grants, used-by, SKILL.md | Yours: all fields | Yours → Trash | `/name` in any composer |
| Automation | New automation | Trigger, agent, skill, next/last run, run log | All fields | → Trash | On/off switch, run now |
| Model profile | — | Settings | Provider and model per profile | — | fast / deep / offline |

## 3. Screens

| Screen | Layout | Fixes |
|---|---|---|
| **Library** | Collections rail → note list (search, filter by status and tag, sort) → reading panel | The old Library crammed review, list and reader together. Review is now a **"To review" list** in the rail, the list shows snippets and tags, and the reader has Note / Details / History tabs so every field is reachable. |
| **Board** | Columns with a quick-add per column, or a list table with row actions → the task panel | A card shows the essentials; the panel shows everything. |
| **Chat** | Thread list → conversation → run steps under each answer | Threads can be renamed and deleted. |
| **Agents · Skills · Automations** | One list per tab → item panel | Every row opens the full panel with edit, duplicate and delete. |
| **Trash** | List of deleted items | Restore or delete forever. |
| **Settings** | Model profiles, vault path, privacy | Editable. |
| **Ctrl K palette** | Search every item, plus actions | Jump to anything, or create anything. |

## 4. Product touches added

- A **Review queue** with a count in the top bar: drafts to accept, failed captures, approvals.
- **Undo everywhere** a change is made (delete, move, accept), via the toast.
- **Relations** in both directions: a note shows the tasks that use it, and a task shows the notes behind it.
- **Empty states that teach**: each empty list says what goes there and how to add the first one.
- **Keyboard**: Ctrl K, `n` for a new item in the current view, Esc to close the panel, Alt+←→ to move a card.
- **Sample-data label** stays visible. Nothing is presented as the owner's real data.

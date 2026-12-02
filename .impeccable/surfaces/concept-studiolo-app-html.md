---
version: 2
slug: "concept-studiolo-app-html"
primary_target: "concept/studiolo-app.html"
related_targets: ["concept/src/skin-notebook.css", "concept/src/base.css", "concept/src/app-core.js"]
---

# Studiolo app UI concept: Library, Board, Chat, Agents, Trash, Settings

Scope and mode: the app's working UI (Operate). The concept holds six views: Library (rail, list, reader with Note / Details / History), Board (kanban and list), Chat (with the run trace), Agents & skills (System and Yours), Trash and Settings. Every item can be viewed in full, edited and deleted, and deletes go to Trash with Undo. All data is synthetic and labelled.

History: v1 metro (rejected), v2 Living Preprint (superseded), v3 07 Espresso Atelier (not chosen). The owner chose **02 Vở Ô Li Notebook** on 2026-12-02, **light only**.

Audience and job: a Vietnamese learner-engineer at a desk on Windows. The jobs are capture → accept a note → link and move tasks → ask and approve, with `@agent` and `/skill` in every composer.

Constraints: WCAG 2.2 AA; every drag has a keyboard path; Vietnamese diacritics; no keyword intent routing; tainted writes always ask; no dark theme.

## Direction contract

THESIS: Studiolo is the notebook you studied in. A sky-blue cover is the sidebar, the pages are ô-li grid paper with a red margin rule, your own actions are written in mực tím, and the teacher's red pen marks only what needs you. This refuses the category default, a grey SaaS sidebar app with pills.

OWN-WORLD: Paper #fdfdff with a violet ô-li grid; cover #1f6fb8; mực tím #5b3fc4 for primary actions, links and selection; red pen #c8102e only for approvals, the review count, overdue and blocked/waiting cards. Be Vietnam Pro for UI text, Patrick Hand for view and item titles (handwriting), JetBrains Mono for IDs. Board column headers are timetable cells. Radius 8px, 1px lift, no gradients, no nested cards.

STORY: The owner sees their own notebook: what they learned, what they have to do, and which helper wants a signature. They trust agents because every answer cites notes and every write waits for their approval.

FIRST VIEWPORT: Blue cover sidebar (Library, Board, Chat, Agents & skills; Trash, Settings at the foot), a top bar with search (Ctrl K), Capture a link and To review (red count), then the Library: collections rail, a searchable list with snippets, and the full note with Edit / Delete.

FORM: Vở Ô Li Notebook, a Vietnamese school notebook. Light only by owner decision.

FINISH: unreviewed and undocumented is unfinished; DESIGN.md records this direction, and the concept passes the detector and the 34-check click-through probe.

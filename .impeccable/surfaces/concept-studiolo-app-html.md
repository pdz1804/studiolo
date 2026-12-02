---
version: 1
slug: "concept-studiolo-app-html"
primary_target: "concept/studiolo-app.html"
related_targets: []
---

# Studiolo app UI concept: Library, Board, Chat, Agents

Scope and mode: the app's working UI (Operate). The concept page holds four views: Library (with Review inbox and Capture), Board (kanban and list), Chat (with the run trace), and Agents/Skills/Automations (System and Yours, with builders). All data is synthetic and labelled. The owner chose this direction from a gallery of 15 on 2026-12-02. The v1 metro build was rejected as "simple, basic, AI slop".

Audience and job: a learner-engineer at a desk on Windows, in light and dark equally. The jobs are capture → accept a note → link and move tasks → ask and approve, with `@agent` and `/skill` in every composer.

Constraints: WCAG 2.2 AA; every drag has a keyboard path; Vietnamese diacritics; no keyword intent routing; tainted writes always ask.

## Direction contract

THESIS: Studiolo reads like the papers its owner studies. Views are numbered sections (§1 Library, §2 Board…). Every answer, card and note points back to its sources as numbered citations, with a References list. This refuses the category default, a grey SaaS sidebar app with pills.

OWN-WORLD: The ground is preprint paper, #fbfbf8 in light and near-black #131311 in dark. Type is Source Serif 4 for text and headings, and JetBrains Mono for IDs, actions and timings. Links and IDs are rubric red. Citations [n] are blue. Rules are 1px ink hairlines under section heads. Agent approvals are boxed theorem-style "Proposition n (pending)" blocks with small caps. Tags are small mono boxes, filled black for must. No shadows beyond 1px paper lift, no gradients.

STORY: The visitor sees that knowledge and work are one cited document. They trust agents because every claim and action carries a reference. They then approve, capture, move or ask.

FIRST VIEWPORT: A top bar holds the brand, the section tabs, search (Ctrl K), Capture a link and Review (3). Below it, a large "§2 Board" with an italic Abstract line, and five numbered sub-section columns of cards with [n] cites. The right column holds the run trace, a diff, the Proposition box with Approve move (rubric red) and Deny, and References at its foot. The composer at the bottom of the board has live @ and / pickers.

FORM: Living Preprint, from arXiv/LaTeX papers. It was the dealt assignment of re-roll round 2 (grounded list position 3). seed:b0da60c748be6a46

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

---
title: "Impeccable design"
status: completed
priority: P1
---

# Phase 02 — Impeccable design (final: 02 Vở Ô Li Notebook, light only, chosen 2026-12-02)

| Step | Result |
|---|---|
| Install | `npx impeccable install --providers=claude --scope=project`: the skill, engine v0.1.34, 5 agents and the design hook |
| Product truth | `PRODUCT.md`, inferred from the PRD. The owner delegated the interview. |
| v1 direction | Metro route lines (Codex-picked). **Rejected by the owner** as basic/AI slop and kept as `concept/v1-metro-rejected.html`. |
| Direction rounds | Bolder re-roll, then re-roll 2, plus 5 directions from the other design skills on this machine, all collected in a 15-card gallery (`concept/directions/`). The owner chose **01 Living Preprint**. |
| Build | `concept/studiolo-app.html`: §1 Library, §2 Board, §3 Chat, §4 Agents, in light and dark, with `@`/`/` pickers, streaming, Proposition approvals, System/Yours builders |
| Gates | The detector is 0 on the file and 0 on all 8 view × theme renders. first-viewport passes at 1440 and 390. 23/23 behaviour tests pass. |
| Finish review | Three fix rounds, then verdict **ship**: `reports/from-impeccable-finish-reviewer-261202-living-preprint-report.md` |
| Design system | `DESIGN.md` plus `.impeccable/design.json`, refreshed after the fixes |

Links:
- concept: [original concept](../../concept/v2-living-preprint-superseded.html)
- gallery: [direction gallery](../../concept/directions/studiolo-directions.html)

## Round 3: owner comparing 02 vs 07 (2026-12-02 16:20)

- Product spec v2: [product-ux-spec.md](product-ux-spec.md). It adds view, edit and delete on every item, Trash with Undo, Ctrl K, and a rebuilt Library.
- One shared app (`concept/src/app-core.js`, `base.css`) with two skins, built by `concept/src/build.py`.
- 02 Vở Ô Li: [final app concept](../../concept/studiolo-app.html)
- 07 Espresso Atelier: [archived concept](../../concept/v3-espresso-atelier-not-chosen.html)
- Side-by-side: [comparison](../../concept/directions/studiolo-02-vs-07.html)
- Checks: 34/34 CRUD click-through tests on both, and the detector shows 0 findings on 6 screens x 2 themes x 2 skins.
- Waiting on: the owner picks 02 or 07. DESIGN.md is then rewritten for the winner.

## Final decision (2026-12-02 16:40)

- The owner chose **02 Vở Ô Li Notebook**, with **no dark theme** ("just use light background like in Library").
- `concept/studiolo-app.html` is now Vở Ô Li, built from `concept/src/` by `build.py`. Archived: `v1-metro-rejected.html`, `v2-living-preprint-superseded.html`, `v3-espresso-atelier-not-chosen.html`.
- `DESIGN.md` and `.impeccable/design.json` were rewritten from the shipped concept. The surface brief `.impeccable/surfaces/concept-studiolo-app-html.md` is now v2.
- Checks: 34/34 CRUD probe, and the app stays light under an OS dark preference (screenshot checked).
- Final concept: [concept/studiolo-app.html](../../concept/studiolo-app.html) (light only)

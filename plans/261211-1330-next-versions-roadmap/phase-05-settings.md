---
title: "v0.5: Settings that cover the whole app"
status: pending
priority: P2
---

Design: the five `design/Settings*.dc.html` files.

| # | Section | Contents |
|---|---|---|
| 1 | Models | Providers and keys, which model does what, how much to think, show thinking in chat |
| 2 | Appearance | Theme, ink colour, title font, text font, text size, spacing, grid paper, live preview |
| 3 | Memory | Already delivered in v0.4 |
| 4 | Agents & tools | Every tool with its id and description, and the score of the tool check |
| 5 | Usage & storage | Tokens per week or month by kind of work, a monthly limit, size of notes, attachments and database, backup |
| 6 | About | Version, updates, vault folder, health |

## Rules

- All four themes ship (owner, 2026-12-11): Vở Ô Li, Giấy ngà, Xanh lá, Bảng đen (dark).
- All looks are sets of the same design tokens. No colour is written directly in a component, so a theme can't break one screen.
- Every theme passes the 4.5:1 text contrast check, and Vietnamese accents are checked in every font. All fonts ship with the app and work offline.
- `DESIGN.md` and `AGENTS.md` say "light only" today. Update both in the same change, because the owner asked for themes on 2026-12-11.
- Usage shows tokens, which the app already records for each run. It doesn't show money: prices change, and a wrong amount is worse than none.
- The monthly limit stops new runs and asks. It never cuts an answer in half.

## Done when

- Changing the theme restyles every screen at once and survives a restart.
- Usage totals match the `runs` table.
- Screenshots of every screen in every theme are checked.
- Retested in the installed app.

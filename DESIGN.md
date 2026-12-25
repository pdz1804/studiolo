---
name: Studiolo
description: A Vietnamese school notebook you can work in. Sky-blue cover sidebar, white o-li grid paper, purple ink for your hand, the teacher's red pen only for what needs you.
colors:
  paper: "#fdfdff"
  leaf: "#ffffff"
  leaf-tint: "#f3f1fb"
  ink: "#1c1b2b"
  muted-ink: "#585670"
  rule: "#e3e0f1"
  rule-strong: "#c9c4e3"
  ink-purple: "#5b3fc4"
  ink-purple-soft: "#efeafd"
  ink-purple-deep: "#4a2fb0"
  on-ink-purple: "#ffffff"
  red-pen: "#c8102e"
  red-pen-soft: "#fdeaed"
  on-red-pen: "#ffffff"
  highlighter: "#8a5a00"
  highlighter-soft: "#fff5df"
  tick-green: "#1f7a45"
  tick-green-soft: "#e4f5ea"
  cover-blue: "#1f6fb8"
  cover-blue-deep: "#16579a"
  cover-blue-soft: "#e8f2fb"
  cover-label-rule: "#9cc5ea"
  margin-rule: "#e05168"
  selection: "#ddd3ff"
typography:
  display:
    fontFamily: "Patrick Hand, Be Vietnam Pro, cursive"
    fontSize: "40px"
    fontWeight: 400
    lineHeight: 1.05
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Patrick Hand, Be Vietnam Pro, cursive"
    fontSize: "34px"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Patrick Hand, Be Vietnam Pro, cursive"
    fontSize: "28px"
    fontWeight: 400
    lineHeight: 1.2
  column-head:
    fontFamily: "Patrick Hand, Be Vietnam Pro, cursive"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.5
  heading:
    fontFamily: "Be Vietnam Pro, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.5
  reading:
    fontFamily: "Be Vietnam Pro, Segoe UI, system-ui, sans-serif"
    fontSize: "16.5px"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "Be Vietnam Pro, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Be Vietnam Pro, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.5
  button:
    fontFamily: "Be Vietnam Pro, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.5
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  sm: "6px"
  md: "8px"
  cover: "10px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "24px"
components:
  button:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: "0 15px"
    height: "38px"
  button-primary:
    backgroundColor: "{colors.ink-purple}"
    textColor: "{colors.on-ink-purple}"
    rounded: "{rounded.md}"
    padding: "0 15px"
    height: "38px"
  button-danger:
    backgroundColor: "{colors.red-pen}"
    textColor: "{colors.on-red-pen}"
    rounded: "{rounded.md}"
    padding: "0 15px"
    height: "38px"
  nav-item:
    backgroundColor: "{colors.cover-blue}"
    textColor: "{colors.cover-blue-soft}"
    rounded: "{rounded.sm}"
    padding: "9px 12px"
  nav-item-current:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.cover-blue-deep}"
    rounded: "{rounded.sm}"
    padding: "9px 12px"
  brand-label:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cover}"
    padding: "10px 12px"
  column-header:
    backgroundColor: "{colors.cover-blue-soft}"
    textColor: "{colors.cover-blue-deep}"
    typography: "{typography.column-head}"
    padding: "8px 10px"
  card:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "12px"
  note-row:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "12px 14px"
  proposition:
    backgroundColor: "{colors.red-pen-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "14px"
  tag:
    backgroundColor: "{colors.leaf-tint}"
    textColor: "{colors.ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.sm}"
    padding: "1px 8px"
  tag-must:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "1px 8px"
  input:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 11px"
    height: "38px"
  composer:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "8px 8px 8px 16px"
---

# Design System: Studiolo

## Overview

**Creative North Star: "Vở Ô Li" (the school exercise book)**

Studiolo is a Vietnamese school notebook you work in. The sky-blue cover is the sidebar, with a white name label ruled like the front of a vở. The pages are white ô-li grid paper (a 24px square grid with a faint 6px sub-grid) and a red margin rule down the left edge of every view. Titles are handwritten (Patrick Hand), as if copied onto the cover and the page head; everything you read or press is a clean sans (Be Vietnam Pro) that carries Vietnamese diacritics well.

Two pens carry all the meaning. Mực tím, the purple ink of a pupil's fountain pen, is your hand: the primary action, the selected item, the active tab, the caret. The teacher's red pen is reserved for what needs you: the review count, approval propositions, overdue, blocked tasks, and waiting cards. Because red is scarce it stays loud. The board's column headers borrow the timetable (thời khoá biểu): a pale cover-blue strip with a heavy 2px bottom rule.

The system ships four token-based themes (owner decision, 2026-12-11, replacing the earlier light-only rule): **Vở Ô Li** (default, light white ô-li paper), **Giấy ngà** (light warm ivory paper), **Xanh lá** (light soft green paper), and **Bảng đen** (dark chalkboard, `color-scheme: dark`). All four are defined as `[data-theme]` token sets in `frontend/src/ui/tokens.css`, and every text/background pair in every theme meets at least 4.5:1 WCAG contrast.

**Key Characteristics:**
- Sky-blue cover sidebar (232px) beside white grid paper.
- Handwriting for titles and column heads, sans for UI, mono for IDs.
- Purple ink is your action. Red pen is what needs you. Never swapped.
- Flat paper: 1px hairlines and a 1px lift; one soft shadow for floating layers only.
- Four token-based themes (three light, one dark), tokens everywhere, Vietnamese diacritics always intact.

## Colors

A paper-and-ink palette: blue cover, purple ink, red pen, with ok-green and highlighter-amber as small status notes.

### Primary
- **Ink Purple (mực tím)** (#5b3fc4): primary buttons, selected card and note border, active tab underline, switch on, checkboxes, caret, focus ring, blockquote bar. White text on it.
- **Ink Purple Deep** (#4a2fb0): view, note and panel titles, links, `@agent` tokens, the current rail row text.
- **Ink Purple Wash** (#efeafd): active rail row, "Yours" tag, selected tag-filter chip.

### Secondary
- **Cover Blue** (#1f6fb8): the sidebar only, plus the brand mark and the label's inner frame.
- **Cover Blue Deep** (#16579a): current nav item text, brand name, timetable header text and rule.
- **Cover Blue Wash** (#e8f2fb): board column headers.
- **Cover Label Rule** (#9cc5ea): the outer ring of the cover label.

### Tertiary
- **Teacher's Red Pen** (#c8102e): review count, rail count badge, proposition strip and box border, waiting-card border, flags, overdue text, destructive button, error text. White text on it.
- **Red Pen Wash** (#fdeaed): proposition fill, flags and the confirm-delete bar.
- **Margin Rose** (#e05168): the 3px margin rule on every view, nothing else.

### Neutral
- **Paper** (#fdfdff): page ground. **Leaf** (#ffffff): cards, rows, inputs, topbar, reader, composer, palette.
- **Leaf Tint** (#f3f1fb): hover, system tags, your chat bubble, code blocks, picker active row.
- **Ink** (#1c1b2b): text, must tag, toast. **Muted Ink** (#585670): secondary text and IDs.
- **Rule** (#e3e0f1) and **Rule Strong** (#c9c4e3): hairlines and control borders.
- **Highlighter** (#8a5a00 on #fff5df): draft tag and draft bar. **Tick Green** (#1f7a45 on #e4f5ea): ok tag.
- **Selection** (#ddd3ff): text selection.

### Named Rules
**The Red Pen Rule.** Red appears only where the user must act or has been warned: review count, proposition, overdue, blocked task, waiting card, delete, error. A decorative red is a defect.

**The Own Hand Rule.** Purple ink is what you do or have chosen. Never use it for system status, and never use red for a plain action.

**The Grid Rule.** The ô-li grid and margin rule live only on the `.view` page. Cards, panels and the sidebar are flat.

## Typography

**Display Font:** Patrick Hand (with Be Vietnam Pro, cursive)
**Body Font:** Be Vietnam Pro (with Segoe UI, system-ui, sans-serif)
**Serif / Book Font:** Source Serif 4 (with Georgia, serif)
**Mono Font:** JetBrains Mono (with ui-monospace, Consolas, monospace)

**Character:** Handwriting for the notebook voice, a friendly sans for work, mono for what a machine wrote. Tabular numerals are on globally.

### Hierarchy
- **Display** (400, 40px, 1.05): the view title, once per view, in Ink Purple Deep.
- **Headline** (400, 34px, 1.15): the note title in the reader.
- **Title** (400, 28px, 1.2): detail-panel and form titles.
- **Column head** (400, 20px): timetable column headers; brand name 24px, side footer 16px.
- **Heading** (700, 15px): sub-headings inside notes and panels; the brand wordmark is 700 19px.
- **Reading** (400, 16.5px, 1.65): note summary and chat answers at 62-72ch; list titles 15.5px/650.
- **Body** (400, 15px, 1.5): UI text, table cells 14.5px.
- **Button** (600, 14px): buttons, tabs, field text.
- **Label** (600, 13px): field labels, card flags.
- **Mono** (500, 12-12.5px): IDs, tags, counts, kbd, cites, timings.

### Named Rules
**The Hand Split Rule.** Handwriting only for titles and column heads; never for body, buttons or tags.

**The Diacritics Rule.** Every face in the stack must render full Vietnamese; check a string like "Quản lý ghi chú" on any new surface.

## Layout

Two columns: a sticky 232px cover sidebar and a main column with a sticky topbar (search button 340px, capture field), the page, and a credit footer. The Library is three panes (230px rail, list, reader at 72ch) and narrows the rail to 200px at 1180px. The Board is six columns (min 200px, 16px gap). Chat is a 260px thread list plus conversation. The detail panel is fixed at the right, 480px at most.

Below 900px the sidebar becomes a horizontal strip, the topbar wraps (search and capture take full rows), the library and chat stack to one column, and board columns become a horizontal scroll of 82vw cards with proximity snap.

Spacing in use: 6px between tags and rail items, 8-10px between controls and cards, 12-16px between regions, 22-28px page padding.

## Elevation & Depth

Flat paper. Depth is a 1px hairline plus a 1px lift (`0 1px 0 rgba(28,27,43,.05)`) under cards and rows. Selection and waiting use a 1px ring (border plus `0 0 0 1px`). Floating layers (detail panel, picker, palette) use one soft shadow (`0 12px 40px -12px rgba(28,27,43,.28)`); the toast is an inverted ink block with no shadow.

### Named Rules
**The Flat Paper Rule.** Resting surfaces never carry more than the 1px lift. Only layers that float over the page get the soft shadow.

## Shapes

Gently rounded like a notebook sticker: 6px for tags, nav items, kbd, the switch and small controls; 8px for buttons, inputs, cards, rows, composer, palette and toast; 10px for the cover label only. Column headers are square so they read as a ruled table row. No pills; icon buttons are 30px squares with a 6px radius. Dashed borders mean "not yet" (could tag, drop column).

## Components

### Sidebar nav
Sky-blue cover with a white framed name label (blue brand mark, handwritten "Studiolo"). Items are 9px 12px (6px 12px when the side column is in a window 700px high or less), 6px radius, soft-white text; hover adds a 12% white wash; current is a white fill with Cover Blue Deep text at 600. Counts sit right in mono. Trash, Settings and Help (which opens the guides in the browser) sit below a 25% white rule, and on the narrowest screens they take their own row under the label; a handwritten footer reads "Local only · 127.0.0.1".

### Topbar
White strip with a bottom hairline: a search button (opens the palette, shows `Ctrl K`), and a capture field joined to a Capture button. The Inbox sidebar item carries the red-pen count.

### Buttons
- **Default:** leaf, 1px rule-strong border, 38px, 14px/600. Hover: leaf tint. Active: 1px down.
- **Primary:** Ink Purple fill, white text; one per view or panel. Hover brightens 6%.
- **Ghost, Small (32px), Danger (red pen):** danger only for confirmed destructive actions.
- **Focus:** 2px purple outline, 2px offset, on everything interactive.

### Library: rail, list, reader, tabs
The rail is a transparent column of two-line rows; the pressed row takes the purple wash and deep-purple text, with a red-pen badge for counts that need you. The list holds note rows (leaf, hairline, 8px radius, mono ID and date, 15.5px/650 title, muted snippet); the current row gets a purple 1px ring. The reader is white with a left hairline, handwritten title, meta line, an action bar (Edit, Duplicate, Delete), then tabs: transparent buttons with a 2px purple underline when selected.

### Board: columns and cards
Six columns, each with a timetable header (cover-blue wash, 20px handwriting, 2px cover-blue-deep bottom rule, mono count). Cards are leaf, hairline, 8px, 12px padding: mono ID, 650 title, tags, muted meta. Selected: purple ring. Waiting: red-pen border and ring plus a red flag. Dragging is 45% opacity; the drop column gets a 2px dashed purple outline.

### Detail panel
Fixed right sheet, leaf, rule-strong left border, soft shadow, 22px 24px padding, close icon at top right. Handwritten deep-purple title, muted kicker line, a definition grid of fields, steps, comments, history, and the Edit / Duplicate / Delete action bar. Delete asks inline in a red-wash confirm bar.

### Proposition and approval strip (signature)
The only red-washed block. The box has a red-pen 1px border, red-pen wash, 14px padding, 8px radius, with Approve (primary purple) and Deny (default). The strip variant at the top of the board: red wash, 40% red border, bold red lead text. Nothing changes until the user decides.

### Composer and pickers
White 8px box with a contenteditable line (15.5px), a muted hint row and Send. Tokens are 600-weight: `@agent` in deep purple, `/skill` in link purple. Typing `@` or `/` opens a picker above the box (leaf, 8px, panel shadow, muted heading, mono kind at right, tint active row); arrows, Enter or Tab, and Escape drive it. The streaming caret is a 2px purple bar.

### Palette
A native dialog, 640px max, leaf, 8px, panel shadow, 35% black backdrop; search input, a listbox of results with tint on the active row, muted footer hint.

### Toast with Undo
Ink block at bottom centre, paper text, 8px radius, a ghost Undo button inside; a status role, not a modal.

### Trash
A plain view listing deleted items as rows with Restore and delete-forever actions; soft delete is undoable from the toast or from here.

### Tags, inputs, states
Mono 12px tags: must (ink fill), should (tint), could (dashed), draft (highlighter), web (red wash), ok (green wash), yours (purple wash). Fields are 38px with a rule-strong border; invalid takes a red border and a 13px red message. States: hover tint, focus 2px purple ring, disabled 50% opacity; empty states are left-aligned muted text with one next step. Reduced motion removes transitions and the caret blink.

## Do's and Don'ts

### Do:
- **Do** use ink purple for the user's own actions and selections, one primary button per view or panel.
- **Do** keep the teacher's red pen scarce: review count, propositions, overdue, blocked tasks, waiting cards, destructive confirms, errors.
- **Do** define every theme as a full set of design tokens in `tokens.css` with >= 4.5:1 contrast for every text/background pair (`color-scheme: light` on light themes, `dark` on Bảng đen).
- **Do** set titles in Patrick Hand, everything else in Be Vietnam Pro, IDs in JetBrains Mono.
- **Do** test Vietnamese strings with full diacritics on every new surface.
- **Do** keep a keyboard path for every drag and a 2px purple focus ring everywhere.

### Don't:
- **Don't** hard-code colours outside `tokens.css`; a raw colour breaks the four themes.
- **Don't** use red for plain actions or decoration, and don't use purple for system status.
- **Don't** nest cards inside cards; propositions, cards and rows sit directly on the page or panel.
- **Don't** add shadows beyond the 1px lift, except on floating layers (panel, picker, palette).
- **Don't** put the grid or margin rule on cards, sidebar or panels.
- **Don't** use handwriting for body text, buttons or tags.

*Not canonized (defects the build carries, not rules): the small muted `.panel-kicker` line above panel titles is a kicker the craft floor bans. Future surfaces should follow the rules above, not these.*

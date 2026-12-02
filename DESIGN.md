---
name: Studiolo
description: A living preprint you can work in. Numbered sections, cited claims, boxed propositions for every agent write.
colors:
  paper: "#fbfbf8"
  leaf: "#ffffff"
  tint: "#f3f0e7"
  ink: "#121210"
  mute: "#5b5b55"
  rule: "#d6d5cc"
  rubric: "#a31515"
  rubric-soft: "#fbefec"
  cite: "#2a5db0"
  ok: "#2a6a38"
  on-rubric: "#ffffff"
  selection: "#f0d2cf"
  paper-dark: "#131311"
  leaf-dark: "#1b1b18"
  tint-dark: "#22211d"
  ink-dark: "#ecebe5"
  mute-dark: "#a9a8a0"
  rule-dark: "#34332e"
  rubric-dark: "#ef8a7a"
  rubric-soft-dark: "#2c1a17"
  cite-dark: "#93b4f2"
  ok-dark: "#7cc48c"
  on-rubric-dark: "#160b09"
  selection-dark: "#4a2a25"
typography:
  display:
    fontFamily: "Source Serif 4, Georgia, Times New Roman, serif"
    fontSize: "36px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Source Serif 4, Georgia, Times New Roman, serif"
    fontSize: "27px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Source Serif 4, Georgia, Times New Roman, serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.28
  body:
    fontFamily: "Source Serif 4, Georgia, Times New Roman, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  reading:
    fontFamily: "Source Serif 4, Georgia, Times New Roman, serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    letterSpacing: "0em"
rounded:
  xs: "2px"
  sm: "3px"
  md: "4px"
  lg: "5px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "24px"
  xl: "28px"
components:
  button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    height: "34px"
  button-rubric:
    backgroundColor: "{colors.rubric}"
    textColor: "{colors.on-rubric}"
    rounded: "{rounded.md}"
    height: "34px"
  card:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "14px"
  card-selected:
    backgroundColor: "{colors.rubric-soft}"
    textColor: "{colors.ink}"
  proposition:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xs}"
    padding: "14px 16px"
  tag-must:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0 6px"
  tag-wait:
    backgroundColor: "{colors.rubric}"
    textColor: "{colors.on-rubric}"
    rounded: "{rounded.sm}"
    padding: "0 6px"
  composer:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "10px 12px"
---

# Design System: Studiolo

## Overview

**Creative North Star: "The Living Preprint"**

Studiolo reads like the papers its owner studies. Each view is a numbered section (§1 Library, §2 Board, §3 Chat, §4 Agents), each carries an italic Abstract line, and every answer, card and note points back to its sources through numbered citations and a References block. The ground is preprint paper, warm off-white in light and near-black in dark, with ink hairlines doing the work that fills, pills and shadows do in a SaaS app.

Density is that of a working desk: serif text at 15-17px, small mono for identifiers, timings and actions, and columns separated by rules instead of boxes. Boxes are rare and therefore meaningful: the cards on the Board, the composer, and above all the Proposition block, the only boxed decision in the system.

The build confirms the direction contract with no divergence. The v1 metro build is a confirmed rejection ("simple, basic, AI slop"); the grey sidebar-and-pills category default is the anti-reference.

**Key Characteristics:**
- Numbered sections and sub-sections as the only navigation grammar (§1-§4, 2.1-2.5).
- Serif for words, mono for machine things; the split carries meaning.
- Rubric red for links, IDs, the one primary-consequence action, and "waiting".
- Citation blue for [n] references and `/skill` tokens only.
- Hairline ink rules under section heads; 1px paper lift is the only depth.
- Light and dark are equals; both are token-driven and share every rule.

## Colors

A paper-and-ink palette with two functional hues, rubric red and citation blue, plus one confirmation green used only on log results.

### Primary
- **Rubric Red** (#a31515 light, #ef8a7a dark): links, record IDs (T-0117, N-0042), the active tab underline, the selected card border, the count badge, the late and wait tags, `@agent` tokens, the switch when on, and the single consequential button (Approve move). Text on it is **On-Rubric** (#ffffff light, #160b09 dark).
- **Rubric Wash** (#fbefec light, #2c1a17 dark): the selected card background only.

### Secondary
- **Citation Blue** (#2a5db0 light, #93b4f2 dark): citation marks [n], `/skill` tokens, and the focus ring.

### Neutral
- **Preprint Paper** (#fbfbf8 / #131311): page ground and the default button face.
- **Leaf** (#ffffff / #1b1b18): raised surfaces: cards, the Proposition, composer, picker, review inbox.
- **Tint** (#f3f0e7 / #22211d): hover, pressed segment, drop target, diff block, picker active row.
- **Ink** (#121210 / #ecebe5): text, section rules, button borders, the filled must tag, the toast.
- **Margin Grey** (#5b5b55 / #a9a8a0): secondary text, captions, mono timings.
- **Hairline** (#d6d5cc / #34332e): row dividers, quiet borders, switch track.
- **Confirm Green** (#2a6a38 / #7cc48c): check marks and "ok" log results only.
- **Selection** (#f0d2cf / #4a2a25): text selection.

### Named Rules
**The Two-Hue Rule.** Rubric means "this is yours to act on or open"; blue means "this points at a source or names a skill". Never swap them and never add a third accent.

**The Rare Red Rule.** Filled rubric appears at most once per decision: the Approve button, the wait tag. Everything else red is text or a 1px line.

## Typography

**Display / Body Font:** Source Serif 4 (with Georgia, Times New Roman, serif)
**Label / Mono Font:** JetBrains Mono (with ui-monospace, Consolas, monospace)

**Character:** The serif is a paper's body face, comfortable for reading notes in Vietnamese with full diacritics; the mono is the machine's handwriting, reserved for what a program wrote: IDs, actions, timings, keys, table-file paths. Tabular numerals are on globally.

### Hierarchy
- **Display** (700, 36px, 1, -0.02em; 30px under 980px): the section title "§2 Board", once per view.
- **Headline** (700, 27px, 1.2): the note title in the reader. Right-column heading is 20px/700.
- **Title** (600, 17px, 1.28): card text, library list titles, the selected task title.
- **Section head** (600, 16px) with a mono 12.5px rubric number: "2.3 Doing", over a 1px ink rule.
- **Body** (400, 15px, 1.45): table cells, UI text. Reading text is 16px/1.6 at a measure of 66-68ch.
- **Abstract** (italic 15.5px, mute) led by a bold upright 14px "Abstract." in ink.
- **Label / mono** (500, 12-12.5px): IDs, tags, timings, kbd, actions. Table and form labels are 13-14px serif 600.
- **Caption** (14px): "Table n." and "Algorithm n." with the word and number in bold.

### Named Rules
**The Hand Split Rule.** Anything a person wrote or reads is serif; anything a system produced or a person types as a command is mono. A mono ID inside a serif sentence is correct; serif inside a log line is not.

**The Small-Caps Verdict Rule.** Small caps appear only on the word group "Proposition n (state)." They mark a decision, so nothing else uses them.

## Layout

A three-row shell: a top bar, a working area, a footer line. The working area is a section sheet plus a fixed right column (380px, narrowing to 350 at 1520px and 320 at 1240px) divided by an ink hairline. The Board is five equal columns (min 190px, 16px gap), each headed by a numbered sub-section; the Library is a 1 : 1.25 two-column split with a 28px gap; padding on sheets is 22px 24px.

The right column stacks its blocks with a 14px gap. On the Board it holds the Proposition, run trace and References; in the Library it is its own column for the selected note: its ID, a "Cited by." Algorithm-style list, then References, whose cite-label column is content-width (it fits `[S-0031]`) rather than fixed. The Board's keyboard hint ("Drag a card, or select it and press Alt + arrows") sits directly under the Board head.

The top bar is 54px with a 1px ink bottom rule: brand mark, section tabs (mono § number plus label, rubric 2px underline when current), then search with `Ctrl K`, the Capture field, and Review with a count. The search button shows its text label from 1361px up; at 1360px and below it collapses to icon plus `Ctrl K`, and it always carries an aria-label.

Below 980px the shell stacks: the right column drops under the sheet with a top ink rule, the Library collapses to one column, and review rows stack their actions left. On the Board the Proposition becomes a strip at the top of the board, columns become a horizontal scroll of 78vw cards (min 230px) with proximity scroll-snap and an italic cue "Swipe sideways for sections 2.2 to 2.5", and the capture field takes its own full-width row in the top bar (see Components).

Spacing in use is 4-6px inside tags, 8-10px between controls, 12-16px between cards and columns, 20-28px between regions.

## Elevation & Depth

Flat and ruled. Depth is carried by hairline rules, a paper-to-leaf tonal step, and a single 1px paper lift (`box-shadow: 0 1px 0 var(--rule)`) under cards and under the picker, which is a bottom edge, not a blur. No gradients. Pressed buttons shift 1px down.

### Named Rules
**The Paper Lift Rule.** No shadow is larger than 1px offset with zero blur. Floating layers earn separation by a full ink border (the picker: 1.5px ink plus the 1px lift) or an inverted ink fill (the toast), never a soft shadow.

## Shapes

Small, nearly square corners that echo a printed table: 2px for the Proposition, the Proposition strip, the picker, the count badge and the switch knob, 3px for tags, the brand mark and the switch track, 4px for buttons, cards, inputs and the review inbox, 5px for the composer only. There are no pills or circles. Borders are 1px (rule for quiet, ink for primary), 1.5px for the Proposition, the picker and the selected card, 1.5px double-weight rules at the top and bottom of tables. Dashed borders mean "not yet": empty states, blocked tags, the drop target.

## Components

### Buttons
- **Shape:** 4px radius, 34px tall, 1px ink border, 14px serif 600.
- **Default:** paper face, ink text. **Hover:** tint fill. **Active:** 1px down. **Disabled:** 50% opacity.
- **Ink:** ink fill, paper text, for the section's primary action (Review, Send, New agent, Accept note). Hover mixes 15% rubric into the ink.
- **Rubric:** the decision to approve a write; one per Proposition.
- **Quiet:** hairline border, mute text, weight 400; for Edit, Duplicate, Retry.
- **Focus:** 2px citation-blue outline, 2px offset, on every interactive element.

### Cards
- **Style:** leaf fill, 1px hairline border, 4px radius, 14px padding, 10px internal gap, mono rubric ID, 17px/600 title, then a meta row of tag, date, and "cites [n]".
- **Selected:** marked with `aria-current="true"` (also on Library note rows); 1.5px rubric border over rubric wash. **Hover:** border mixes toward ink. **Dragging:** 40% opacity. **Drop column:** tint fill and 1px dashed rubric outline.
- **Keyboard:** focusable; Enter or Space selects, Alt + Left/Right moves between columns.

### Section grammar and references
- **Numbers:** top-level §1-§4; sub-sections 2.1-2.5 on the Board and 1.0-1.1 in the Library, set as mono rubric numerals before a 16px/600 head over an ink rule, with a mono count at the right. Reader headings use bare 1, 2, 3.
- **Citations:** `[n]` in citation blue, mono 600, no underline until hover. The References block closes the right column (top ink rule, bold "References", a cite column of 26px, then a mono rubric ID plus the note title). In the reader, a source cite may be `[S-0031]`.

### Proposition box (signature)
The only boxed decision. Leaf fill, 1.5px ink border, 2px radius, 14px 16px padding. Italic 16.5px sentence led by bold small-caps "Proposition n (pending)." then the claim with a [n] citation. A row below holds Approve move (rubric) at left and Deny (default) at right, with the italic hint "Nothing changes until you decide." After a decision the label becomes "(approved)" or "(denied)", the text mutes, and the buttons are replaced by one hint line. At 980px and below a Strip variant (same border, radius and small caps, 10px 12px padding, 15px) replaces it at the top of the board with both buttons.

### Run trace (Algorithm n.)
A caption "Algorithm n. Agent does X" between two ink rules. Each step is a four-column grid: right-aligned mono line number (22px), a 16px status icon (green check, rubric clock when waiting), mono action name with a mono mute read/write/stream word and a 13px mute detail line, then a mono timing. A waiting step prints "waiting" in rubric. The header reads "Run R-0312 1.9 s · 4 steps · 0 writes". A diff block under it is a tint panel with mono rows: mute struck-through "- 2.2 To do" then "+ 2.3 Doing".

### Tags
Small mono boxes, 12px/20px, 3px radius, 1px border. The vocabulary is fixed:
- **must**: filled ink. **should**: hairline border, mute text. **could**: dotted hairline border, mute text.
- **late**: rubric border and text, clock icon, "overdue Tue 2 Dec". **blocked**: dashed ink border, mute text, ban icon.
- **wait**: filled rubric, pause icon, "awaiting approval".
- **System**: hairline border, mute. **Yours**: rubric border and text.

### Composer
A 5px-radius leaf box with a 1px ink border, a contenteditable line (16.5px, italic mute placeholder, rubric text caret), and a hint row with `@` agent, `/` skill, an italic note and Send. Inserted tokens are non-editable 600-weight text: `@agent` in rubric, `/skill` in citation blue. The streaming caret in chat is a drawn 2px-wide rubric bar, 1em tall, blinking in steps. Typing `@` or `/` opens a picker above it (1.5px ink border, 2px radius, 1px paper lift, no soft shadow): an italic 12.5px heading "Agents, yours first", options ordered Yours, then System, then Actions (`@new-agent`, `/new-skill`, which open the builder). Each option shows the token, a mono kind and profile, and a 13px description; the active row is tint. Arrow keys, Enter or Tab, and Escape drive it; an empty match offers the builder.

### Tables
Captions read "Table n." in bold plus a sentence, above the table. Header cells are 13px/600 mute with a 1.5px ink rule on top and a 1px ink rule below; rows are hairline separated; the last row closes with a 1.5px ink rule. Mono cells carry profiles, actions, file paths and times; a waiting last-run prints in rubric and an ok one in green.

### Navigation and inputs
- **Section tabs:** mute until hover, ink with weight 600 and a rubric 2px underline when current. Agents-page tabs use the same underline and darken to ink on hover. Library note rows (`.paper`) underline their title on hover and turn it rubric when current. A note's ID sits in its italic byline beside the author, with no eyebrow above the title.
- **Segmented control:** 32px buttons, hairline border; pressed has ink border and tint fill.
- **Fields:** 1px ink border, 4px radius, leaf fill, 14px/600 label with 13px mute help; textareas are 13px mono. Checkboxes and the switch use rubric. The switch is a square-cornered 38x22 track (3px) with a 2px-radius knob, hairline when off, rubric when on. The count badge is a 2px-radius rubric block. The agent builder copies a source agent's profile, skills and grants into a new "(mine)" copy; names accept letters and marks from any language, plus numbers, spaces, dashes and parentheses; a name that collides with an existing agent shows an inline rubric error under the field (`aria-invalid`) and keeps focus there.
- **Review rows:** a leaf inbox with an ink border; each row is a sentence, a mute sub line, and right-aligned actions; text that came from the web is italic rubric ("It came from the web, so any write it suggests will ask you.").
- **Empty state:** dashed hairline box, italic mute text with one next action.
- **Toast:** ink fill, paper text, 4px radius, centred at the bottom for 2.4 s.

## Do's and Don'ts

### Do:
- **Do** open every view with a "§n Title" display head and an italic "Abstract." line.
- **Do** give every agent claim, card and answer a numbered citation that resolves in a References block.
- **Do** put every agent write behind a Proposition box with Approve and Deny, and make Approve the only filled-rubric button there.
- **Do** list Yours before System in every picker and table.
- **Do** render run traces as numbered Algorithm blocks with mono action, kind and timing.
- **Do** keep all colors on tokens and test light and dark together; focus is always the 2px citation-blue ring.
- **Do** keep a keyboard path for every drag (Alt + arrows) and write Vietnamese in serif with diacritics intact.

### Don't:
- **Don't** add shadows beyond the 1px paper lift, gradients, or emoji.
- **Don't** add eyebrow kickers or small uppercase labels above headings; the section number is the only lead-in.
- **Don't** introduce pills, avatars, sidebars or grey-on-grey SaaS chrome; the v1 metro build and the category default are confirmed rejections.
- **Don't** box anything other than cards, the composer, the review inbox and the Proposition.
- **Don't** use small caps outside "Proposition n".
- **Don't** use blue for anything but citations, `/skill` tokens and focus.

*Not canonized (defect the build carries, not a rule): some inline SVG icons and the builder error line are sized or colored with inline styles instead of tokens and classes. Future surfaces should follow the rules above, not this.*

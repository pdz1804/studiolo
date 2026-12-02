disposition: fix

Unread or unverifiable: Skills and Automations tabs, Board list view, Capture flow, mobile Library/Chat/Agents (no captures). `.impeccable/build` is blocked by the scout hook, so persistence rests on PRODUCT.md existing. Code-led build, so no state file is required. Contrast was judged by eye, not measured.

## persistence
Pass. PRODUCT.md exists. Code-led build: no comp, no state.json, no diff report required. FORM carries `seed:b0da60c748be6a46`, a reference rather than a raw key (not re-checked with `--check-seed`). DESIGN.md absent: expected, since it is written after this review. Check 0: all six captures are present, non-blank and match their filenames. mobile.png is a full-page capture, 390x~1147.

## fidelity
No approved comp. TYPE, MATERIAL and GROUND are judged against OWN-WORLD.
- TYPE: match. Overpass at UI scale with Overpass Mono for catalogue numbers and timings. No system display face.
- MATERIAL: match. Hairline seams, no faked bevel or emboss, no shadows.
- GROUND: match. Cool signage-white on light, deep navy rail. In dark the rail is almost the same value as the ground, so the rail/ground split is thin. Adaptation: dark theme.
- Navy rail with round line badges (B/L/C/A/S/Au): match.
- Route strips on cards: match, but they only restate the column the card sits in.
- Selected-card route and run trace as a vertical route: match.
- Approval gate as interchange ring: partial. The ring exists only in the run trace. On the card it is a tinted text pill ("Approval"); "Blocked" is also a pill. The THESIS refuses status text badges.
- Priority as fixed stroke ramp: contradicted in effect. "should" and "could" read as near-identical rings at about 12px.
- Catalogue numbers on every object: partial. Present on notes, tasks, runs and captures. Missing on agents, skills, automations and conversations.
- Agents as named cast with name plate, profile and note: match.
- System vs Yours tiers: match, with separate sections and tier tags.
- Route lines only in run and task lifecycle views (Codex adjustment): the Library Review inbox draws a capture route strip, an adaptation citing THESIS ("captures travel a line"). Chat shows a route only for the run trace. Acceptable.
- Added without approval: none.

## ceiling
Unused native devices:
- The rail never draws the map itself (connected line, termini, interchange between modules).
- Line colour is almost absent from page level on Library, Chat and Agents. Blue is in small squares, magenta only in the tab underline, so the "one colour per line" idea stops at the rail.
- The Done terminus is a rotated label.
- Route strips duplicate column position instead of carrying information the column does not, such as a blocker or the run's stations.
- Dark rail is not separated from the ground.
Raster gap: none relevant, since this is a UI concept. No image generation existed.

## material_fixes
1. Copy and typography, all views: the middle-dot separator has no space after it. Examples: "Run R-0311 ·Board Keeper", "Librarian ·fast", "docs ·internal lessons", "Granted 2 actions ·0 write", "Last run C-0019 ·14:01", "From web page ·writes ask you", "Studiolo ·app UI concept ·all notes…". Fix the shared separator (probably a pseudo-element, or whitespace collapsed in the markup) so it renders " · " with equal spacing on both sides.
2. Agents view (and Skills/Automations, and the Chat conversation list): give every agent, skill, automation and conversation a catalogue number (A-0001, S-, U-, C-), shown on the name plate in Overpass Mono. Add a tiny last-run route strip to each agent plate. Rebalance the Yours row: one card plus a dashed tile leaves the right half empty. Break up the identical four-up System card grid, for example by varying the plate and strip content. Currently this view could belong to any dashboard.
3. `.card` "Approval" and "Blocked" pills: replace the tinted text badges with a station marker on the card's route strip, an interchange ring for approval and a barred station for blocked. Make the ring visibly different from the current-station ring, which is the same open circle today. Keep the text only in the accessible name, or as a small label next to the ring.
4. Priority marker (must/should/could): the ring ramp is not legible at about 12px. Widen the stroke steps to roughly 3 / 2 / 1px (must filled, should ring, could hairline), and test the ramp in light and dark.
5. Mobile (390): the top chrome takes about 150px before the title (search, capture, orphan Review row, then filters). Merge search and capture into one row and put the Review count beside it. Restore the Studiolo wordmark, which is missing. Confirm the bottom nav is `position:fixed` or sticky, because in this full-page capture it sits in flow below the board. Bring the nav labels up from about 10px.
6. Board Done column: the collapsed rotated "Done 2" is the line's terminus but is nearly unreadable and hides content. At 1440 show it horizontally, or show a compact column with the latest card, instead of rotated text.
7. Dark theme: lift the rail's separation from the page ground (a seam or a value step), so the navy-rail-plus-signage-ground world survives in dark.
8. Route strip on cards: make it carry information the column does not (blocked-by, run step, linked note), or drop the redundancy. Order this last.

## keep
The route-strip and run-trace vocabulary, catalogue-number mono plates, hairline seams with no shadows, Overpass type, the System/Yours tiering, and the approval strip on mobile.

Status: DONE

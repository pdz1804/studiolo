# Verdict pass 3: Studiolo Living Preprint

Evidence: all ten captures are valid and newer than the artifact (concept\studiolo-app.html written 15:16:54; f-* and desktop.png 15:18:16 to 15:20:50; mobile.png 15:21:20). desktop.png is 1440x900, mobile.png is 390x2047 full page, and the eight f-* captures are 1440x900. The captures are visually unchanged from the last pass; the Board, Chat and Library views keep the intended content (the original chat answer is present). The four items concern behaviour, so they were judged from the source.

## verdict

1. Fix 7, builder prefill and collision check: resolved.
   - `SPEC` (lines 663-669) now carries profile index, skills and granted actions for each agent. `openBuilder` checks the matching grants and skills and selects the profile option (Distiller gives deep, library.draft on, library.search off).
   - A collision check against existing agent names rejects "Librarian" with "An agent called @Librarian already exists. Pick another name." Editing Paper Scout itself is allowed. The check applies to agents only (`data-kind="agent"`), which is correct.
2. Regression 1, Vietnamese names: resolved. The test is `/[^\p{L}\p{N}\s().-]/u` (line 708) and the message reads "Use letters (any language), numbers, spaces or dashes." "Thư viện riêng" in precomposed form passes.
3. Regression 2, Due sort: resolved. `day()` puts overdue tasks first (-100 + day) and tasks with no date last (999), and `renderList()` is followed by a re-focus of the same header button (line 588).
4. Regression 3, live region: resolved. `#announce` is a separate `sr` live region (line 337). `#msgs` no longer has `aria-live`. It announces "<agent> answered: <text>" once, when the stream finishes (line 649).

Regressions from this batch: none that are material. Two nits, neither blocking:
- `SPEC` does not match the Agents table for two rows. Librarian is listed as "5 read actions" but its builder copy checks 3; Board Keeper is listed as "4 actions · 2 write" but its builder copy checks 3 with 1 write. Align the SPEC or the table text.
- The name check lacks `\p{M}`, so a name pasted in decomposed Unicode form (combining marks) is rejected. Add `\p{M}` to the class.

## remaining
Clear on the four scored items. The two nits above are optional. This ship covers the four scored items from the last report, which closes the full list of eight fixes and three regressions. It does not extend to surfaces I did not re-inspect.

disposition: ship

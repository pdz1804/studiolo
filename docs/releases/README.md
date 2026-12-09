# Release notes

Every release has notes here, one file per version: `v<version>.md`, matching the version in
`desktop/src-tauri/tauri.conf.json`. Write them in the same change that bumps the version.

`pnpm check:release-notes` (also in `pnpm check`, the pre-push hook, CI and the release workflow)
fails when the current version has no notes. The release workflow uses the file as the text of the
GitHub release and as the `notes` field of `latest.json`. The app updates itself silently at
launch and does not show the notes yet, so the release page is where people read them.

Shape, written for people who use the app rather than for developers:

```markdown
# Studiolo v1.2.3

One or two sentences: what this release is about, and whether to update now.

## Fixed
- What was broken, as the user saw it, and what happens now.

## New
- What you can now do.

## Changed
- What works differently.

## Known problems
- What still does not work, and any way around it.
```

Leave out headings that have no items. Use one `- ` line per change, and do not wrap lines: a
GitHub release page shows every line break. Write no TODO or TBD: the check refuses them.

# Studiolo website

The landing page and user guides, built with [Astro Starlight](https://starlight.astro.build/). It is
its own pnpm root with its own lockfile, so the app's install and CI do not depend on it. It is
published at https://pdz1804.github.io/studiolo/. A merge does not republish it: run
`gh workflow run pages.yml --ref main` after a change under `site/` lands.

```bash
cd site
pnpm install
pnpm dev        # http://localhost:4321/studiolo/ (search needs a build)
pnpm typecheck
pnpm build      # also checks the theme registry and every internal link
pnpm preview    # serve the build
```

- `src/pages/index.astro`: the landing page.
- `src/content/docs/guide/`: the user guides. Link to another guide as its file (`install.md`): the
  link then works on GitHub, and the build turns it into the page address.
- `src/assets/shots/`: screenshots of the app with sample data. Look at a new one before adding it:
  it must not show a file path, a user name or a key.

## Add a theme

A theme is one look of the landing page. The switch and the page are built from the registry.

1. Add an entry to `src/themes/registry.ts`: `id`, `label`, `headline`, `lead`, `blocks`
   (`shot`, `session`, `steps`, in the order to show them) and `shot`. `marked` is optional.
2. Add `src/themes/<id>.css`. Under `html[data-look="<id>"]`, set every `--look-*` property listed in
   `src/themes/check.ts`. Arrange `.hero`, `.copy` and `[data-block]` under `[data-look="<id>"]`;
   without any arrangement the hero is one column.

Nothing else changes. The build fails if an entry has no stylesheet or misses a property. The first
entry is the default: it shows without JavaScript and when a remembered id no longer exists. Check
contrast and a phone width for the new look.

A new kind of hero block needs a component in `src/components/landing/` and a branch in `Hero.astro`.

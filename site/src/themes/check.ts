import type { Theme } from "./registry";

/** The custom properties the shared landing components read. Every look defines all of them. */
const TOKENS = [
  "--look-bg",
  "--look-ink",
  "--look-muted",
  "--look-title",
  "--look-title-font",
  "--look-bar-bg",
  "--look-bar-ink",
  "--look-line",
  "--look-card",
  "--look-primary-bg",
  "--look-primary-ink",
  "--look-focus",
  "--look-body-font",
  "--look-hand-font",
  "--look-mono-font",
  "--look-selection-bg",
  "--look-selection-ink",
  "--look-shadow",
  "--look-ok",
  "--look-page-image",
  "--look-page-size",
];

/** Fails the build when a registry entry and its stylesheet do not match. */
export function assertThemesStyled(
  themes: readonly Theme[],
  stylesheets: Record<string, string>,
): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { id, headline, marked } of themes) {
    if (marked !== undefined && headline.split(marked).length !== 2) {
      problems.push(`${id}: "${marked}" must occur exactly once in the headline`);
    }
    if (!/^[a-z][a-z0-9-]*$/.test(id)) problems.push(`"${id}" is not a lowercase-dash id`);
    if (seen.has(id)) problems.push(`"${id}" is listed twice`);
    seen.add(id);
    const css = stylesheets[`../themes/${id}.css`];
    if (css === undefined) {
      problems.push(`"${id}" has no stylesheet src/themes/${id}.css`);
      continue;
    }
    if (!css.includes(`[data-look="${id}"]`)) {
      problems.push(`${id}.css has no [data-look="${id}"] rule`);
    }
    for (const token of TOKENS) {
      if (!css.includes(`${token}:`)) problems.push(`${id}.css does not set ${token}`);
    }
  }
  if (problems.length > 0) throw new Error(`Theme check failed:\n- ${problems.join("\n- ")}`);
}

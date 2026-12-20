import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_FILE = join(SRC_DIR, "ui", "tokens.css");

// CSS Color Module Level 4 named colours. `transparent` and `currentColor` are
// keywords rather than named colours and are allowed.
const NAMED_COLORS = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
  blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk
  crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki
  darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
  dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite
  gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
  lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
  magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
  steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow
  yellowgreen`.split(/\s+/),
);

const HEX_COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-f])/i;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(/i;

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.isFile() && entry.name.endsWith(".css") ? [path] : [];
  });
}

function declarations(css: string): Array<{ property: string; value: string }> {
  const source = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const found: Array<{ property: string; value: string }> = [];
  let depth = 0;
  let buffer = "";

  const check = () => {
    if (depth === 0) return;
    const colon = buffer.indexOf(":");
    if (colon === -1) return;
    found.push({
      property: buffer.slice(0, colon).trim(),
      value: buffer.slice(colon + 1).trim(),
    });
  };

  for (const char of source) {
    if (char === "{") {
      buffer = "";
      depth += 1;
    } else if (char === "}") {
      check();
      buffer = "";
      depth = Math.max(0, depth - 1);
    } else if (char === ";") {
      check();
      buffer = "";
    } else {
      buffer += char;
    }
  }
  return found;
}

function colorViolations(css: string): string[] {
  const violations: string[] = [];
  for (const { property, value } of declarations(css)) {
    if (HEX_COLOR.test(value)) violations.push(`${property}: ${value} (hex colour)`);
    if (COLOR_FUNCTION.test(value)) {
      violations.push(`${property}: ${value} (colour function)`);
    }
    for (const token of value.match(/[a-z0-9-]+/gi) ?? []) {
      if (!token.startsWith("-") && NAMED_COLORS.has(token.toLowerCase())) {
        violations.push(`${property}: ${value} (named colour ${token})`);
      }
    }
  }
  return violations;
}

const THEMES = ["oli", "nga", "la", "bang"] as const;

const TEXT_BG_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ["--ink", "--bg", "body text on page"],
  ["--ink", "--surface", "body text on card/surface"],
  ["--ink", "--surface-2", "body text on tinted surface"],
  ["--muted", "--bg", "muted text on page"],
  ["--muted", "--surface", "muted text on card/surface"],
  ["--muted", "--surface-2", "muted text on tinted surface"],
  ["--on-accent", "--accent", "primary button label"],
  ["--accent-ink", "--bg", "accent heading on page"],
  ["--accent-ink", "--surface", "accent heading on card/surface"],
  ["--accent-ink", "--accent-soft", "active item text on accent wash"],
  ["--ink", "--accent-soft", "note text on accent wash"],
  ["--ink", "--sel", "selected text"],
  ["--ink", "--warn-soft", "banner text on highlighter wash"],
  ["--ink", "--danger-soft", "confirm text on red wash"],
  ["--link", "--bg", "link on page"],
  ["--link", "--surface", "link on card/surface"],
  ["--on-danger", "--danger", "danger button/badge label"],
  ["--danger", "--bg", "error text on page"],
  ["--danger", "--surface", "error text on card/surface"],
  ["--danger", "--danger-soft", "flag/proposition text on red wash"],
  ["--warn", "--bg", "warning text on page"],
  ["--warn", "--surface", "warning text on card/surface"],
  ["--warn", "--warn-soft", "draft tag text on highlighter wash"],
  ["--ok", "--bg", "ok text on page"],
  ["--ok", "--surface", "ok text on card/surface"],
  ["--ok", "--ok-soft", "ok tag text on green wash"],
  ["--side-ink", "--side-bg", "sidebar ink on cover"],
  ["--side-muted", "--side-bg", "sidebar nav item on cover"],
  ["--side-active-ink", "--side-active", "current sidebar nav item"],
  ["--side-active-ink", "--surface", "brand label text on surface"],
  ["--cover-blue-deep", "--cover-blue-soft", "board timetable header"],
  ["--bg", "--ink", "toast / must tag text"],
];

const INKS = ["tim", "xanh", "la"] as const;
const ACCENT_TOKENS = new Set([
  "--accent",
  "--on-accent",
  "--accent-soft",
  "--accent-ink",
  "--link",
  "--focus",
  "--sel",
]);

interface CssBlock {
  selector: string;
  vars: Record<string, string>;
}

function parseBlocks(css: string): CssBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: CssBlock[] = [];
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of source.matchAll(blockRe)) {
    const selector = match[1]?.trim() ?? "";
    const body = match[2] ?? "";
    const vars: Record<string, string> = {};
    for (const decl of body.split(";")) {
      const colon = decl.indexOf(":");
      if (colon === -1) continue;
      const prop = decl.slice(0, colon).trim();
      const val = decl.slice(colon + 1).trim();
      if (prop.startsWith("--")) vars[prop] = val;
    }
    blocks.push({ selector, vars });
  }
  return blocks;
}

function parseThemeTokens(css: string): Record<string, Record<string, string>> {
  const themes: Record<string, Record<string, string>> = {};
  for (const block of parseBlocks(css)) {
    if (block.selector.includes("[data-ink")) continue;
    for (const theme of THEMES) {
      if (block.selector.includes(`[data-theme="${theme}"]`)) {
        themes[theme] = { ...themes[theme], ...block.vars };
      }
    }
  }
  return themes;
}

interface InkBlock extends CssBlock {
  theme: (typeof THEMES)[number] | null;
  ink: string;
}

function parseInkBlocks(css: string): InkBlock[] {
  const blocks: InkBlock[] = [];
  for (const block of parseBlocks(css)) {
    const ink = /\[data-ink="([a-z]+)"\]/.exec(block.selector)?.[1];
    if (!ink) continue;
    const theme = THEMES.find((name) => block.selector.includes(`[data-theme="${name}"]`)) ?? null;
    blocks.push({ ...block, theme, ink });
  }
  return blocks;
}

function inkTokens(
  themes: Record<string, Record<string, string>>,
  inkBlocks: InkBlock[],
  theme: (typeof THEMES)[number],
  ink: (typeof INKS)[number],
): Record<string, string> {
  let tokens = { ...themes[theme] };
  if (ink === "tim") return tokens;
  for (const block of inkBlocks) {
    if (block.ink === ink && (block.theme === null || block.theme === theme)) {
      tokens = { ...tokens, ...block.vars };
    }
  }
  return tokens;
}

function cssRules(
  css: string,
): Array<{ selector: string; declarations: Array<{ property: string; value: string }> }> {
  const source = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const rules: Array<{
    selector: string;
    declarations: Array<{ property: string; value: string }>;
  }> = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]?.trim() ?? "";
    const body = match[2] ?? "";
    const decls = body.split(";").flatMap((part) => {
      const colon = part.indexOf(":");
      if (colon === -1) return [];
      return [{ property: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim() }];
    });
    rules.push({ selector, declarations: decls });
  }
  return rules;
}

function cssTextBgPairs(themeTokens: Record<string, string>): Array<[string, string, string]> {
  const aliases = new Map<string, string>();
  const rules: Array<{
    selector: string;
    declarations: Array<{ property: string; value: string }>;
  }> = [];

  for (const file of cssFiles(SRC_DIR)) {
    if (file === TOKENS_FILE) continue;
    for (const rule of cssRules(readFileSync(file, "utf8"))) {
      rules.push({
        selector: `${relative(SRC_DIR, file)} ${rule.selector}`,
        declarations: rule.declarations,
      });
      for (const { property, value } of rule.declarations) {
        if (property.startsWith("--") && /^var\(--[a-z0-9-]+\)$/.test(value)) {
          aliases.set(property, value.slice(4, -1));
        }
      }
    }
  }

  const resolve = (value: string): string | undefined => {
    const match = /^var\((--[a-z0-9-]+)\)$/.exec(value);
    const first = match?.[1];
    if (!first) return undefined;
    let token = first;
    for (let depth = 0; depth < 5 && !themeTokens[token] && aliases.has(token); depth += 1) {
      const next = aliases.get(token);
      if (!next) break;
      token = next;
    }
    return themeTokens[token] ? token : undefined;
  };

  const pairs = new Map<string, [string, string, string]>();
  for (const { selector, declarations: decls } of rules) {
    const colors = decls.filter((d) => d.property === "color").map((d) => resolve(d.value));
    const backgrounds = decls
      .filter((d) => d.property === "background" || d.property === "background-color")
      .map((d) => resolve(d.value));
    for (const fg of colors) {
      if (!fg) continue;
      for (const bg of backgrounds) {
        const bgValue = bg ? themeTokens[bg] : undefined;
        if (!bg || !bgValue || !/^#[0-9a-f]{3,8}$/i.test(bgValue)) continue;
        const key = `${fg}|${bg}`;
        if (!pairs.has(key)) pairs.set(key, [fg, bg, `rule ${selector}`]);
      }
    }
  }
  return [...pairs.values()];
}

function relativeLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) {
    throw new Error(`Expected 3- or 6-digit hex colour, got "${hex}"`);
  }
  const channel = (offset: number) => {
    const s = Number.parseInt(full.slice(offset, offset + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("design tokens", () => {
  it("recognises literal colours in declarations", () => {
    expect(colorViolations(`a { color: #${"123456"}; }`)).toHaveLength(1);
    expect(colorViolations(`a { color: ${"rgb"}(0 0 0 / 50%); }`)).toHaveLength(1);
    expect(colorViolations("a { color: red; }")).toHaveLength(1);
    expect(colorViolations("a { color: darkgrey; }")).toHaveLength(1);
    expect(
      colorViolations(
        `/* red #${"fff"} */ a { color: var(--red); border-color: transparent; outline-color: currentColor; }`,
      ),
    ).toEqual([]);
  });

  it("keeps every colour outside tokens.css in a design token", () => {
    const files = cssFiles(SRC_DIR);
    expect(files).toContain(TOKENS_FILE);
    expect(files.length).toBeGreaterThan(1);

    const violations = files
      .filter((file) => file !== TOKENS_FILE)
      .flatMap((file) =>
        colorViolations(readFileSync(file, "utf8")).map(
          (violation) => `${relative(SRC_DIR, file)}: ${violation}`,
        ),
      );

    expect(violations).toEqual([]);
  });

  it("defines the same colour tokens in every theme", () => {
    const themes = parseThemeTokens(readFileSync(TOKENS_FILE, "utf8"));
    const base = themes.oli ?? {};
    const colourTokens = Object.entries(base)
      .filter(([, value]) => /^#[0-9a-f]{3,8}$/i.test(value) || /^rgba?\(/i.test(value))
      .map(([token]) => token);
    expect(colourTokens.length).toBeGreaterThan(0);

    const missing: string[] = [];
    for (const theme of THEMES) {
      const tokens = themes[theme] ?? {};
      for (const token of colourTokens) {
        if (!(token in tokens)) missing.push(`${theme}: missing ${token}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("defines every ink block with only accent tokens", () => {
    const blocks = parseInkBlocks(readFileSync(TOKENS_FILE, "utf8"));
    expect(blocks.length).toBeGreaterThan(0);
    const extra: string[] = [];
    for (const block of blocks) {
      for (const token of Object.keys(block.vars)) {
        if (!ACCENT_TOKENS.has(token)) extra.push(`${block.selector}: ${token}`);
      }
    }
    expect(extra).toEqual([]);
  });

  it("defines all four themes in every ink with >= 4.5:1 contrast for every text/background pair", () => {
    const css = readFileSync(TOKENS_FILE, "utf8");
    const themes = parseThemeTokens(css);
    const inkBlocks = parseInkBlocks(css);
    const pairsByKey = new Map<string, readonly [string, string, string]>();
    for (const pair of TEXT_BG_PAIRS) pairsByKey.set(`${pair[0]}|${pair[1]}`, pair);
    for (const pair of cssTextBgPairs(themes.oli ?? {})) {
      const key = `${pair[0]}|${pair[1]}`;
      if (!pairsByKey.has(key)) pairsByKey.set(key, pair);
    }
    const pairs = [...pairsByKey.values()];
    const failures: string[] = [];

    for (const theme of THEMES) {
      expect(themes[theme], `missing theme block for data-theme="${theme}"`).toBeDefined();
      for (const ink of INKS) {
        const tokens = inkTokens(themes, inkBlocks, theme, ink);
        const name = `${theme}/${ink}`;
        for (const [fgVar, bgVar, label] of pairs) {
          const fg = tokens[fgVar];
          const bg = tokens[bgVar];
          if (!fg || !bg) {
            failures.push(`${name}: missing ${fgVar} or ${bgVar} (${label})`);
            continue;
          }
          const ratio = contrastRatio(fg, bg);
          if (ratio < 4.5) {
            failures.push(
              `${name}: ${fgVar} (${fg}) on ${bgVar} (${bg}) for ${label} is ${ratio.toFixed(2)}:1 (< 4.5:1)`,
            );
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });
});

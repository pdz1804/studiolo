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
});

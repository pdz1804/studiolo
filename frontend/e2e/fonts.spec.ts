import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const SAMPLE = "Quản lý ghi chú";
const FONTS_SOURCE = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "ui", "fonts.ts");

function bundledFonts(): Array<{ family: string; weight: string }> {
  const source = readFileSync(FONTS_SOURCE, "utf8");
  const frontendDir = join(dirname(FONTS_SOURCE), "..", "..");
  const imports = [...source.matchAll(/@fontsource\/([a-z0-9-]+)\/(\d+)\.css/g)];
  if (imports.length === 0) throw new Error("expected @fontsource imports in fonts.ts");
  return imports.map(([, slug, weight]) => {
    const cssPath = join(
      frontendDir,
      "node_modules",
      "@fontsource",
      slug ?? "",
      `${weight ?? ""}.css`,
    );
    const css = readFileSync(cssPath, "utf8");
    const family = /font-family:\s*['"]([^'"]+)['"]/.exec(css)?.[1];
    const declaredWeight = /font-weight:\s*(\d+)/.exec(css)?.[1];
    if (!family || !declaredWeight) throw new Error(`could not read face from ${cssPath}`);
    return { family, weight: declaredWeight };
  });
}

const BUNDLED_FONTS = bundledFonts();

test("renders Vietnamese sample in every bundled font with no fallback", async ({ page }) => {
  await page.goto("/");

  // Ensure every bundled font family + weight loads the Vietnamese subset for SAMPLE.
  const loadedFaces = await page.evaluate(
    async ({ sample, fonts }) => {
      await document.fonts.ready;
      const results: Array<{ family: string; weight: string; loadedCount: number }> = [];
      for (const { family, weight } of fonts) {
        const faces = await document.fonts.load(`${weight} 20px "${family}"`, sample);
        const loadedCount = faces.filter(
          (f) => f.status === "loaded" && f.weight === weight,
        ).length;
        results.push({ family, weight, loadedCount });
      }
      return results;
    },
    { sample: SAMPLE, fonts: BUNDLED_FONTS },
  );

  for (const result of loadedFaces) {
    expect(
      result.loadedCount,
      `${result.family} ${result.weight} did not load any FontFace for "${SAMPLE}"`,
    ).toBeGreaterThan(0);
  }

  // Use CDP CSS.getPlatformFontsForNode to prove every glyph in SAMPLE came from
  // the bundled custom font with zero fallback to system fonts.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");

  for (const { family, weight } of BUNDLED_FONTS) {
    const id = `font-check-${family.toLowerCase().replaceAll(" ", "-")}-${weight}`;
    await page.evaluate(
      ({ elId, fam, wt, text }) => {
        const existing = document.getElementById(elId);
        existing?.remove();
        const span = document.createElement("span");
        span.id = elId;
        span.textContent = text;
        span.style.fontFamily = `"${fam}", sans-serif`;
        span.style.fontWeight = wt;
        span.style.fontSize = "24px";
        document.body.appendChild(span);
      },
      { elId: id, fam: family, wt: weight, text: SAMPLE },
    );

    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: `#${id}`,
    });
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });

    expect(
      fonts.length,
      `${family} ${weight} fell back to multiple fonts for "${SAMPLE}": ${JSON.stringify(fonts)}`,
    ).toBe(1);
    expect(
      fonts[0]?.isCustomFont,
      `${family} ${weight} did not use custom webfont for "${SAMPLE}": ${JSON.stringify(fonts)}`,
    ).toBe(true);
    expect(
      fonts[0]?.familyName,
      `${family} ${weight} resolved to unexpected font: ${JSON.stringify(fonts)}`,
    ).toContain(family);
  }
});

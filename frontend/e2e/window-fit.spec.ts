import { expect, type Page, test } from "@playwright/test";

// The app frame fills the window, and only the panes inside it scroll. A page even one pixel taller
// than the window gets a second, full-height scrollbar beside the real one.
const SCREENS = [
  "/inbox",
  "/recall",
  "/library",
  "/board",
  "/chat",
  "/agents",
  "/automations",
  "/trash",
  "/settings",
];
// The window's first size, and a small one that still has the side-by-side layout.
const WINDOWS = [
  { width: 1280, height: 840 },
  { width: 1000, height: 600 },
];

async function pageOverflow(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    return {
      down: root.scrollHeight - root.clientHeight,
      across: root.scrollWidth - root.clientWidth,
    };
  });
}

for (const size of WINDOWS) {
  test(`no screen is bigger than a ${size.width} x ${size.height} window`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const path of SCREENS) {
      await page.goto(path);
      await expect(page.getByRole("main")).not.toBeEmpty();
      await page.waitForLoadState("networkidle");
      expect(await pageOverflow(page), path).toEqual({ down: 0, across: 0 });
    }
  });
}

import { expect, type Page, test } from "@playwright/test";

async function layoutBoxes(page: Page) {
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  const content = page.locator(".settings-content");
  await expect(nav).toBeVisible();
  await expect(content).toBeVisible();
  const navBox = await nav.boundingBox();
  const contentBox = await content.boundingBox();
  if (!navBox || !contentBox) throw new Error("missing settings layout boxes");
  return { nav: navBox, content: contentBox };
}

test("settings menu sits beside the content on desktop and stacks at 800 px", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/settings/appearance");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const wide = await layoutBoxes(page);
  expect(wide.nav.x + wide.nav.width).toBeLessThanOrEqual(wide.content.x + 1);
  expect(wide.content.x - (wide.nav.x + wide.nav.width)).toBeGreaterThan(8);
  expect(wide.nav.y).toBeLessThan(wide.content.y + wide.content.height);
  expect(wide.content.y).toBeLessThan(wide.nav.y + wide.nav.height);

  await page.setViewportSize({ width: 800, height: 900 });
  await page.evaluate(() => document.fonts.ready);

  const narrow = await layoutBoxes(page);
  expect(narrow.nav.y + narrow.nav.height).toBeLessThanOrEqual(narrow.content.y + 1);
  expect(narrow.content.y - (narrow.nav.y + narrow.nav.height)).toBeGreaterThan(4);
  expect(narrow.content.x + narrow.content.width).toBeLessThanOrEqual(800.5);
});

test("old and new settings addresses open their pages", async ({ page }) => {
  const cases = [
    { path: "/settings", heading: "Settings", level: 1 },
    { path: "/settings/memory", heading: "Memory", level: 2 },
    { path: "/settings/tools", heading: "Agents & tools", level: 2 },
    { path: "/settings/agents", heading: "Agents & tools", level: 2 },
    { path: "/settings/coding-agents", heading: "Connect an agent", level: 2 },
    { path: "/settings/connect", heading: "Connect an agent", level: 2 },
    { path: "/settings/browser", heading: "Browser", level: 2 },
    { path: "/settings/appearance", heading: "Appearance", level: 2 },
    { path: "/settings/usage", heading: "Usage & budget", level: 2 },
    { path: "/settings/storage", heading: "Storage & search", level: 2 },
    { path: "/settings/about", heading: "About", level: 2 },
  ] as const;
  for (const item of cases) {
    await page.goto(item.path);
    await expect(
      page.getByRole("heading", { name: item.heading, level: item.level }),
      item.path,
    ).toBeVisible();
  }
});

test("the bookmarklet is on Browser and storage and search are on Storage & search", async ({
  page,
}) => {
  await page.goto("/settings/browser");
  await expect(page.getByRole("heading", { name: "Browser", level: 2 })).toBeVisible();
  const bookmarklet = page.getByRole("link", { name: "Save to Studiolo" });
  await expect(bookmarklet).toBeVisible();
  expect(await bookmarklet.getAttribute("href")).toMatch(/^javascript:/);

  await page.goto("/settings/coding-agents");
  await expect(page.getByRole("heading", { name: "Connect an agent", level: 2 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Save to Studiolo" })).toHaveCount(0);

  await page.goto("/settings/storage");
  await expect(page.getByRole("heading", { name: "Storage & search", level: 2 })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Search notes by meaning" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back up" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Manage", exact: true })).toBeVisible();

  await page.goto("/settings/usage");
  await expect(page.getByRole("heading", { name: "Usage & budget", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back up" })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Search notes by meaning" })).toHaveCount(0);
});

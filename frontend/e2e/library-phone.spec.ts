import { expect, type Page, test } from "@playwright/test";

// A phone is one screen at a time: the Library shows the list of notes, and a note opens on its own
// screen with a Back control. The route (`?note=`) stays the source of truth, so browser Back works.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("every nav destination is reachable without horizontal scrolling", async ({ page }) => {
  await page.goto("/library");
  await expectNoHorizontalScroll(page);
  const links = page.locator(".side nav a");
  expect(await links.count()).toBe(11);
  for (const link of await links.all()) {
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // keyboard: the last destination takes focus without any scrolling container
  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "Help" }).focus();
  await expectNoHorizontalScroll(page);
});

test("on the narrowest phone no nav link covers the brand", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/library");
  const brand = await page.locator(".side .brand").boundingBox();
  if (!brand) throw new Error("the brand is not on the page");
  const links = await page.locator(".side nav a").all();
  expect(links.length).toBe(11);
  for (const link of links) {
    const box = await link.boundingBox();
    if (!box) throw new Error("a nav link is not on the page");
    const covers =
      box.x < brand.x + brand.width &&
      brand.x < box.x + box.width &&
      box.y < brand.y + brand.height &&
      brand.y < box.y + box.height;
    expect(covers, await link.innerText()).toBe(false);
  }
  await expectNoHorizontalScroll(page);
});

test("the list comes first, a note opens on its own screen, Back returns to the list", async ({
  page,
}) => {
  const id = unique();
  const title = `Điện thoại ${id}`;
  await page.goto("/library");
  await expectNoHorizontalScroll(page);
  // the collections rail is one compact row, so notes start inside the first screenful
  const rail = await page.getByRole("navigation", { name: "Collections" }).boundingBox();
  expect(rail?.height ?? 999).toBeLessThanOrEqual(80);

  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Note, in Markdown").fill(`Ghi chú trên điện thoại ${id}`);
  await page.getByRole("button", { name: "Save" }).click();

  const reader = page.getByRole("region", { name: "Note", exact: true });
  const list = page.getByRole("region", { name: "Notes" });
  await expect(reader.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  // the reader is a screen of its own: the list is not on the page
  await expect(list).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Collections" })).toBeHidden();
  await expectNoHorizontalScroll(page);

  await reader.getByRole("button", { name: "Back to notes" }).click();
  await expect(page).not.toHaveURL(/note=/);
  await expect(reader).toBeHidden();
  const row = list.getByRole("button", { name: new RegExp(title) });
  await expect(row).toBeVisible();
  // the first row, not this test's own: tests running beside it add notes above
  const firstRow = await list.getByRole("listitem").first().boundingBox();
  const top = firstRow?.y ?? Number.POSITIVE_INFINITY;
  expect(top).toBeLessThan(844);
  await expectNoHorizontalScroll(page);

  // tapping a note opens it, and the browser's own Back button returns to the list too
  await list.getByRole("button", { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(/note=/);
  await expect(reader.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  await expect(reader.getByRole("button", { name: "Back to notes" })).toBeVisible();
  await expect(list).toBeHidden();
  await page.goBack();
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  await expect(reader).toBeHidden();
});

test("the Back control is not shown on a desktop-sized window", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library");
  await expect(page.getByRole("region", { name: "Notes" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Note", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Back to/ })).toHaveCount(0);
});

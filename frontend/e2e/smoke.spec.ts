import { expect, test } from "@playwright/test";

test("shell renders and the API reports ok", async ({ page }) => {
  await page.goto("/");

  const main = page.getByRole("navigation", { name: "Main" });
  for (const label of ["Library", "Board", "Chat", "Agents & skills"]) {
    await expect(main.getByRole("link", { name: label })).toBeVisible();
  }
  const more = page.getByRole("navigation", { name: "More" });
  for (const label of ["Trash", "Settings"]) {
    await expect(more.getByRole("link", { name: label })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "All notes" })).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "About" })
    .click();
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
});

test("navigation switches the page, and every screen is a real one", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("navigation", { name: "Main" });
  for (const [label, path] of [
    ["Board", "/board"],
    ["Chat", "/chat"],
    ["Agents & skills", "/agents"],
    ["Library", "/library"],
  ] as const) {
    await main.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`${path}(\\?|$)`));
    await expect(page.getByRole("main")).not.toBeEmpty();
  }
  await expect(page.getByText("arrives in a later phase")).toHaveCount(0);
});

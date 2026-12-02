import { expect, test } from "@playwright/test";

test("shell renders and the API reports ok", async ({ page }) => {
  await page.goto("/");

  const nav = page.getByRole("navigation", { name: "Main" });
  for (const label of ["Library", "Board", "Chat", "Agents & skills", "Trash", "Settings"]) {
    await expect(nav.getByRole("link", { name: label })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
  await expect(page.getByTestId("api-health")).toContainText("API: ok");
});

test("navigation switches the page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Board" }).click();
  await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();
});

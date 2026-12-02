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
  await expect(page.getByTestId("api-health")).toContainText("API: ok");
});

test("navigation switches the page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Board" }).click();
  await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();
  await expect(page.getByText("arrives in a later phase")).toBeVisible();
});

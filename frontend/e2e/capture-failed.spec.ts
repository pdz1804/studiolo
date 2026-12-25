import { expect, test } from "@playwright/test";

// Runs in the `chromium` project: the production backend, which refuses loopback addresses. It is
// the only spec that leaves a failed capture on that backend, so the Inbox count is exact.
test("a capture the app refuses lands in 'Captures that didn't work', and Dismiss can be undone", async ({
  page,
}) => {
  const url = `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/article`;
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill(url);
  await page.getByRole("button", { name: "Capture" }).click();
  await expect(page.getByRole("status")).toContainText("Capturing");
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("failed", { timeout: 15_000 });

  // The red count on Inbox includes the failure.
  const toReview = page.getByRole("navigation", { name: "Main" }).getByRole("link", {
    name: /^Inbox/,
  });
  await expect(toReview).toContainText("1");
  await toReview.click();

  const group = page.getByRole("region", { name: /Captures that didn't work/ });
  await expect(group.getByRole("heading", { level: 2 })).toContainText("1");
  const row = group.getByRole("listitem");
  await expect(row.getByText("Could not fetch")).toBeVisible();
  await expect(
    row.getByText("That address is on your own network, so Studiolo won't fetch it."),
  ).toBeVisible();
  await expect(row.getByText(url)).toBeVisible();
  await expect(row.getByText("1 attempt")).toBeVisible();
  // The raw address of the server never appears as a reason, and an own-network address is
  // never offered a Settings link (that is only for a missing drafting model).
  await expect(row.getByRole("link", { name: /Settings/ })).toHaveCount(0);

  // Keyboard: Dismiss is reachable and works with Enter.
  const dismiss = row.getByRole("button", { name: /^Dismiss failed capture/ });
  await dismiss.focus();
  await page.keyboard.press("Enter");
  // The row is gone and focus moved to the group heading (nothing is left to land on).
  await expect(row).toHaveCount(0);
  await expect(group.getByRole("heading", { level: 2 })).toBeFocused();
  // Nothing waits any more, so the badge is gone rather than a red 0.
  await expect(toReview).toHaveText("Inbox");

  // Undo is in the toast and brings the row back.
  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  await expect(toReview).toContainText("1");

  // Dismiss again and find it under "Show dismissed", where it can be brought back.
  await page
    .getByRole("region", { name: /Captures that didn't work/ })
    .getByRole("button", { name: /^Dismiss failed capture/ })
    .click();
  // Nothing waits any more, so the badge is gone rather than a red 0.
  await expect(toReview).toHaveText("Inbox");
  await page.getByRole("button", { name: "Show dismissed" }).click();
  await expect(page.getByRole("button", { name: /^Bring back failed capture/ })).toBeVisible();
});

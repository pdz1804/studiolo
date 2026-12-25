import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { FAIL_ONCE_TITLE, FIXTURE_TITLE } from "./global-setup";

// Runs only in the `capture-e2e` project: the test-only backend may fetch the loopback fixture page
// and drafts with a scripted model (title below). Everything else is the real app in a real browser.
// The tests share one backend: a draft one test leaves behind has the same scripted title as the
// next one, and a CI retry runs on top of what the failed attempt left. So every count below is
// read from the API before the step and checked relative to it, never as an absolute number.
test.describe.configure({ mode: "serial" });

const DRAFT_TITLE = "Học tiếng Việt ở Sài Gòn";

/** A fixture URL whose first request fails, unique per attempt so a CI retry fails first too. */
function failingFixtureUrl(path: "fail-once" | "flaky", testInfo: TestInfo) {
  const key = `${testInfo.workerIndex}x${testInfo.repeatEachIndex}x${testInfo.retry}x${Math.random().toString(36).slice(2, 8)}`;
  return `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/${path}?key=${key}`;
}

/** What the server holds right now: pending drafts (and those with the scripted title) + failures. */
async function reviewState(page: Page) {
  return page.evaluate(async (title) => {
    const post = async (action: string, body: unknown) => {
      const res = await fetch(`/api/actions/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.json();
    };
    const review = (await post("library.review.list", { status: "pending" })) as {
      items: { title: string }[];
    };
    const failed = (await post("capture.list", { filter: "failed" })) as { total: number };
    return {
      toReview: review.items.length + failed.total,
      scripted: review.items.filter((item) => item.title === title).length,
    };
  }, DRAFT_TITLE);
}

/** Every draft with the scripted title in Inbox. */
function scriptedDrafts(page: Page) {
  return page
    .getByRole("region", { name: /Drafts to check/ })
    .getByRole("button", { name: new RegExp(DRAFT_TITLE) });
}

/** The Inbox sidebar link, which carries the count of drafts and failed captures. */
function inboxLink(page: Page) {
  return page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Inbox/ });
}

test("capture a page, watch it become a draft, accept it into the Library", async ({
  page,
}, testInfo) => {
  const fixtureUrl = `http://127.0.0.1:${process.env.STUDIOLO_FIXTURE_PORT}/article`;
  await page.goto("/library");
  const before = await reviewState(page);

  await page.getByLabel("Link to capture").fill(fixtureUrl);
  await page.getByRole("button", { name: "Capture" }).click();
  await expect(page.getByRole("status")).toContainText("Capturing");

  // Live status: the strip follows the pipeline and ends on "drafted"; the count goes up by one.
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("drafted", { timeout: 30_000 });
  await expect(strip).toContainText(FIXTURE_TITLE);
  await expect(inboxLink(page)).toHaveText(new RegExp(`\\b${before.toReview + 1}$`));

  // The draft waits in Inbox, marked as untrusted web content, with the run that wrote it.
  // Earlier drafts may share the scripted title, so open the one whose source is this page.
  await strip.getByRole("link", { name: "Open Inbox" }).click();
  const draft = page.getByRole("region", { name: "Draft" });
  const candidates = scriptedDrafts(page);
  await expect(candidates).toHaveCount(before.scripted + 1);
  for (const candidate of await candidates.all()) {
    await candidate.click();
    await expect(draft.getByRole("heading", { name: DRAFT_TITLE, level: 2 })).toBeVisible();
    if (await draft.getByText(`Source: ${fixtureUrl}`).isVisible()) break;
  }
  await expect(draft.getByText("From the web, untrusted")).toBeVisible();
  await expect(draft.getByText(`Source: ${fixtureUrl}`)).toBeVisible();
  await expect(draft.getByText(/succeeded/)).toBeVisible();
  // The server checked each claim quote against the stored page; the full body and source stay.
  const claims = draft.getByRole("region", { name: "Claim checks" });
  await expect(claims.getByText("Verified")).toHaveCount(2);
  await expect(claims.getByText("Flagged")).toHaveCount(2);
  await expect(claims.getByText("This quote was not found in the stored source.")).toBeVisible();
  // In a short window the pane scrolls: the action row must reach its bottom edge, or the draft
  // shows through underneath it.
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 1366, height: 600 });
  const gap = await page.locator(".inbox-draft-pane").evaluate((pane) => {
    pane.scrollTop = 0;
    const row = pane.querySelector(".inbox-acts");
    if (!row || pane.scrollHeight <= pane.clientHeight) return null;
    return Math.abs(pane.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom);
  });
  expect(gap).not.toBeNull();
  expect(gap).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
  await expect(
    claims.getByText("No quote from the source was given for this claim."),
  ).toBeVisible();
  await expect(draft.getByText("Nghe nhiều")).toBeVisible();
  const source = page.getByRole("region", { name: "Source" });
  await expect(source.getByText("Chợ Bến Thành mở cửa từ rất sớm.")).toBeVisible();

  // The marks stay while editing, so nothing flagged is accepted unseen.
  await draft.getByRole("button", { name: "Edit first (E)" }).click();
  await expect(claims.getByText("Flagged")).toHaveCount(2);
  await draft.getByRole("button", { name: "Cancel edit" }).click();

  // The marks stay readable in every theme, at the narrow and the usual width.
  for (const width of [800, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["oli", "nga", "la", "bang"]) {
      await page.evaluate((name) => {
        document.documentElement.dataset.theme = name;
      }, theme);
      await claims.scrollIntoViewIfNeeded();
      await claims.screenshot({ path: testInfo.outputPath(`claims-${theme}-${width}.png`) });
      await page.screenshot({ path: testInfo.outputPath(`inbox-${theme}-${width}.png`) });
      const scan = await new AxeBuilder({ page })
        .include(".inbox-claims")
        .withRules(["color-contrast"])
        .analyze();
      expect(scan.violations, `${theme} ${width}px contrast`).toEqual([]);
      const overflow = await claims.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, `${theme} ${width}px overflow`).toBeLessThanOrEqual(0);
    }
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "oli";
  });

  // Nothing is a note until it is accepted.
  await draft.getByRole("button", { name: "Accept and next (A)" }).click();
  await expect(page.getByRole("status")).toContainText("Accepted as");
  await page.locator(".toast").getByRole("button", { name: "Open", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("button", { name: /All notes/ })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Notes" })
      .getByRole("button", { name: new RegExp(DRAFT_TITLE) })
      .first(),
  ).toBeVisible();
});

test("a failed draft step shows in Inbox and Retry turns it into a draft", async ({
  page,
}, testInfo) => {
  const url = failingFixtureUrl("fail-once", testInfo);
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill(url);
  await page.getByRole("button", { name: "Capture" }).click();
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("failed", { timeout: 30_000 });

  await inboxLink(page).click();
  const group = page.getByRole("region", { name: /Captures that didn't work/ });
  const row = group.getByRole("listitem").filter({ hasText: url });
  await expect(row.getByText("Could not draft")).toBeVisible();
  await expect(row.getByText("The drafting model returned an error.")).toBeVisible();
  await expect(row.getByText("1 attempt")).toBeVisible();
  // Nothing from the provider's raw error reaches the screen.
  await expect(page.getByText("api.internal.test")).toHaveCount(0);

  const before = await reviewState(page);
  await row.getByRole("button", { name: /^Retry capture of/ }).click();
  await expect(page.locator(".toast", { hasText: "Trying again (attempt 2)" })).toBeVisible();

  // The second attempt succeeds: the failure leaves the group and exactly one draft appears.
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await expect(scriptedDrafts(page)).toHaveCount(before.scripted + 1, { timeout: 30_000 });
  await expect(strip).toContainText(FAIL_ONCE_TITLE, { timeout: 30_000 });
});

test("a failed fetch shows in Inbox and Retry fetches the page again", async ({
  page,
}, testInfo) => {
  // The fixture answers 503 the first time for this attempt's key and the article after that.
  const url = failingFixtureUrl("flaky", testInfo);
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill(url);
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state").first()).toContainText("failed", {
    timeout: 30_000,
  });

  await inboxLink(page).click();
  const group = page.getByRole("region", { name: /Captures that didn't work/ });
  const row = group.getByRole("listitem").filter({ hasText: url });
  await expect(row.getByText("Could not fetch")).toBeVisible();
  await expect(row.getByText(/answered with an error \(503\)/)).toBeVisible();

  const before = await reviewState(page);
  await row.getByRole("button", { name: /^Retry capture of/ }).click();
  await expect(page.locator(".toast", { hasText: "Trying again (attempt 2)" })).toBeVisible();
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  // Focus stays in the group: on the next failure's Retry, or on the heading once it is empty.
  await expect(
    group
      .getByRole("heading", { level: 2 })
      .or(group.getByRole("button", { name: /^Retry capture of/ }).first()),
  ).toBeFocused();
  await expect(scriptedDrafts(page)).toHaveCount(before.scripted + 1, { timeout: 30_000 });
});

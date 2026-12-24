import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. The data dir is shared by every
// test in the run, so each test uses titles no other test can collide with and never asserts on
// global counts or on the position of a card among other tests' cards.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// These tests share one board and one live event stream. Run one after another, so a drag never
// lands among cards another test is still moving and no test sees another's refreshes mid-gesture.
test.describe.configure({ mode: "serial" });

const card = (page: Page, title: string) => page.locator("li.card", { hasText: title });
const column = (page: Page, key: string) => page.locator(`section.col[data-col="${key}"]`);
const moved = (page: Page) =>
  page.waitForResponse(
    (r) =>
      r.url().includes("/api/actions/board.tasks.move") &&
      r.request().method() === "POST" &&
      r.ok(),
  );

async function addTask(page: Page, title: string, columnLabel = "Inbox") {
  await page.getByRole("button", { name: `Add a task to ${columnLabel}` }).click();
  await page.getByLabel(`New task in ${columnLabel}`).fill(title);
  await page.getByLabel(`New task in ${columnLabel}`).press("Enter");
  await expect(card(page, title)).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

/** Press, move in small steps and release: dnd-kit needs real pointer movement to start a drag. */
async function dragTo(page: Page, from: ReturnType<typeof card>, to: ReturnType<typeof column>) {
  // Other tests add cards to the shared board, which can push this one below the fold.
  await from.scrollIntoViewIfNeeded();
  const source = await from.boundingBox();
  if (!source) throw new Error("drag source is not visible");
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, {
    steps: 4,
  });
  // Other tests change this shared board while we drag, so look for the target afresh each time.
  // Aim inside the visible part of the column body, away from the scroll container's edges: dnd-kit
  // auto-scrolls near them, which moves the column away from a pointer pinned to the viewport top.
  await expect(async () => {
    const point = await to.locator("ul.col-body").evaluate((body) => {
      const view = body.closest(".view")?.getBoundingClientRect();
      const target = body.getBoundingClientRect();
      if (!view) return null;
      const left = Math.max(target.left, view.left) + 4;
      const right = Math.min(target.right, view.right) - 4;
      const top = Math.max(target.top, view.top) + 4;
      const bottom = Math.min(target.bottom, view.bottom) - 4;
      if (right <= left || bottom <= top) return null;
      const safeTop = Math.max(top, view.top + view.height * 0.25);
      const safeBottom = Math.min(bottom, view.top + view.height * 0.75);
      return {
        x: (left + right) / 2,
        y: safeBottom > safeTop ? (safeTop + safeBottom) / 2 : (top + bottom) / 2,
      };
    });
    if (!point) throw new Error("drop target is not visible");
    await page.mouse.move(point.x, point.y, { steps: 10 });
    await expect(to).toHaveClass(/(^| )drop( |$)/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.mouse.up();
}

test("a drag move and a keyboard move both persist across a reload", async ({ page }) => {
  const title = `Drag ${unique()}`;
  await page.goto("/board");
  await addTask(page, title);
  await expect(column(page, "inbox").locator("li.card", { hasText: title })).toBeVisible();

  // pointer
  const dragSaved = moved(page);
  await dragTo(page, card(page, title), column(page, "doing"));
  await dragSaved;
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();
  await expect(page.locator("[data-board-announce]")).toContainText("dropped in Doing");
  await page.reload();
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();

  // keyboard: Alt+Right, and the card keeps focus so a second press works without clicking again
  const open = card(page, title).getByRole("button", { name: /^Open T-/ });
  await open.focus();
  const first = moved(page);
  await page.keyboard.press("Alt+ArrowRight");
  await first;
  await expect(page.locator("[data-board-announce]")).toContainText("moved to Review");
  await expect(column(page, "review").locator("li.card", { hasText: title })).toBeVisible();
  await expect(card(page, title).getByRole("button", { name: /^Open T-/ })).toBeFocused();
  const back = moved(page);
  await page.keyboard.press("Alt+ArrowLeft");
  await back;
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();
  await expect(card(page, title).getByRole("button", { name: /^Open T-/ })).toBeFocused();
  const again = moved(page);
  await page.keyboard.press("Alt+ArrowRight");
  await again;
  await expect(column(page, "review").locator("li.card", { hasText: title })).toBeVisible();
  await page.reload();
  await expect(column(page, "review").locator("li.card", { hasText: title })).toBeVisible();
});

test("Alt+Up and Alt+Down reorder within a column and persist", async ({ page }) => {
  // Blocked is used by no other test, so the neighbours of these cards are only these cards.
  const id = unique();
  const [a, b, c] = [`First ${id}`, `Second ${id}`, `Third ${id}`];
  await page.goto("/board");
  for (const title of [a, b, c]) await addTask(page, title, "Blocked");
  const titles = async () =>
    (await column(page, "blocked").locator("li.card .card-title").allTextContents()).filter((t) =>
      t.includes(id),
    );
  expect(await titles()).toEqual([a, b, c]);

  const open = card(page, c).getByRole("button", { name: /^Open T-/ });
  await open.focus();
  let saved = moved(page);
  await page.keyboard.press("Alt+ArrowUp");
  await saved;
  await expect.poll(titles).toEqual([a, c, b]);
  await expect(page.locator("[data-board-announce]")).toContainText("moved up in Blocked");
  await expect(card(page, c).getByRole("button", { name: /^Open T-/ })).toBeFocused();
  saved = moved(page);
  await page.keyboard.press("Alt+ArrowUp");
  await saved;
  await expect.poll(titles).toEqual([c, a, b]);

  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.locator("[data-board-announce]")).toContainText("already first in Blocked");

  saved = moved(page);
  await page.keyboard.press("Alt+ArrowDown");
  await saved;
  await expect.poll(titles).toEqual([a, c, b]);
  await page.reload();
  await expect.poll(titles).toEqual([a, c, b]);
});

test("an agent proposal shows the red pen, and Approve runs it once", async ({ page }) => {
  const title = `Proposal-${unique()}`;
  await page.goto("/board");
  await addTask(page, title);
  const ref = (await card(page, title).locator(".idf").textContent()) ?? "";
  expect(ref).toMatch(/^T-\d+$/);

  const ask = (to: string) =>
    execFileSync(
      "uv",
      ["run", "python", "-m", "tests.e2e_board_agent", "--title", title, "--column", to],
      {
        cwd: resolve(process.cwd(), "..", "backend"),
        env: { ...process.env, STUDIOLO_HOME: process.env.STUDIOLO_E2E_HOME },
        shell: process.platform === "win32",
        encoding: "utf8",
      },
    ).trim();
  const approvalId = ask("doing");
  expect(approvalId).toMatch(/^[0-9a-f-]{36}$/);

  // the strip and the card flag arrive over the live connection, no reload
  const strip = page.getByRole("region", { name: "Agent proposals" });
  const line = (to: string) =>
    strip.getByRole("listitem").filter({ hasText: `move ${ref} to ${to}` });
  await expect(line("Doing")).toContainText("wants to move");
  await expect(card(page, title)).toContainText("Waiting for your approval");
  await expect(column(page, "inbox").locator("li.card", { hasText: title })).toBeVisible();

  // the panel shows the same proposal with its own Approve and Reject
  await card(page, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  const panel = page.getByRole("dialog", { name: /^Task T-/ });
  await expect(panel.getByRole("group", { name: "Agent proposal" })).toContainText("wants to move");
  await page.getByRole("button", { name: "Close panel" }).click();

  const approve = line("Doing").getByRole("button", { name: `Approve: move ${ref} to Doing` });
  await approve.click();
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();
  await expect(card(page, title)).not.toContainText("Waiting for your approval");
  await expect(line("Doing")).toHaveCount(0);
  await page.reload();
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();

  // a second proposal can be rejected: nothing moves
  ask("done");
  await expect(line("Done")).toContainText(`move ${ref} to Done`);
  await line("Done")
    .getByRole("button", { name: `Reject: move ${ref} to Done` })
    .click();
  await expect(line("Done")).toHaveCount(0);
  await expect(column(page, "doing").locator("li.card", { hasText: title })).toBeVisible();
});

test("task panel: edit, checklist, comment, linked note, duplicate, delete and undo", async ({
  page,
}) => {
  const id = unique();
  const title = `Panel ${id}`;
  const noteTitle = `Source note ${id}`;
  await page.goto("/library");
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(noteTitle);
  await page.getByLabel("Note, in Markdown").fill("Why the task exists.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: noteTitle, level: 2 })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Board" }).click();
  await addTask(page, title);
  await card(page, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  const panel = page.getByRole("dialog", { name: /^Task T-/ });
  await expect(panel.getByRole("heading", { name: title, level: 2 })).toBeVisible();

  // edit
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Title").fill(`${title} edited`);
  await page.getByLabel("Description, in Markdown").fill("Do **the thing**.");
  await page.getByLabel("Priority").selectOption("must");
  await page.getByLabel("Due date").fill("2020-01-02");
  await page.getByLabel("Owner").fill("Su");
  await page.getByRole("button", { name: "Save task" }).click();
  await expect(panel.getByRole("heading", { name: `${title} edited`, level: 2 })).toBeVisible();
  await expect(panel.locator("strong", { hasText: "the thing" })).toBeVisible();
  await expect(panel.getByText("(overdue)")).toBeVisible();
  const edited = `${title} edited`;
  await expect(card(page, edited)).toContainText("Overdue");

  // checklist
  await panel.getByLabel("New checklist item").fill("first step");
  await panel.getByRole("button", { name: "Add item" }).click();
  await panel.getByRole("checkbox", { name: "first step" }).check();
  await expect(card(page, edited)).toContainText("1/1 done");
  await panel.getByRole("button", { name: 'Edit "first step"' }).click();
  await panel.getByLabel("Reword checklist item").fill("renamed step");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByRole("checkbox", { name: "renamed step" })).toBeChecked();

  // comment and history
  await panel.getByLabel("Add a comment").fill("A first thought");
  await panel.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(panel.getByText("A first thought")).toBeVisible();
  await expect(panel.getByRole("list").filter({ hasText: "comment" }).last()).toBeVisible();

  // linked note, both directions
  await panel.getByLabel("Note to link").selectOption({ label: noteTitle });
  await panel.getByRole("button", { name: "Link note" }).click();
  await expect(panel.getByRole("link", { name: new RegExp(noteTitle) })).toBeVisible();
  await panel.getByRole("link", { name: new RegExp(noteTitle) }).click();
  await expect(page).toHaveURL(/\/library\?.*note=/);
  const reader = page.getByRole("region", { name: "Note", exact: true });
  await reader.getByRole("tab", { name: "Details" }).click();
  await expect(reader.getByRole("link", { name: new RegExp(edited) })).toBeVisible();
  await reader.getByRole("link", { name: new RegExp(edited) }).click();
  await expect(page).toHaveURL(/\/board\?.*task=/);

  // duplicate opens the copy for editing
  await page
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Duplicate" })
    .click();
  await expect(page.getByLabel("Title")).toHaveValue(`${edited} (copy)`);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(card(page, `${edited} (copy)`)).toBeVisible();

  // delete the copy, Undo brings it back, delete it again and use Trash
  await page
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(card(page, `${edited} (copy)`)).toHaveCount(0);
  // focus lands on a neighbouring card (or the Board heading), never on the page body
  await expect(page.locator(".card-open:focus, [data-board-heading]:focus")).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(page, `${edited} (copy)`)).toBeVisible();
  await card(page, `${edited} (copy)`)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  await page
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Delete" })
    .click();
  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "Trash" }).click();
  const row = page.getByRole("row", { name: new RegExp(`${edited} \\(copy\\)`) });
  await expect(row).toContainText("Task");
  await row.getByRole("button", { name: /^Restore/ }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Board" }).click();
  await expect(card(page, `${edited} (copy)`)).toBeVisible();
});

test("a stale edit is refused with a way to keep the text", async ({ page, context }) => {
  const title = `Conflict ${unique()}`;
  await page.goto("/board");
  await addTask(page, title);
  await card(page, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  await page
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page.getByLabel("Title").fill(`${title} mine`);

  // the same task is changed in another tab first
  const other = await context.newPage();
  await other.goto("/board");
  await card(other, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  await other
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await other.getByLabel("Title").fill(`${title} theirs`);
  await other.getByRole("button", { name: "Save task" }).click();
  await expect(other.getByRole("heading", { name: `${title} theirs`, level: 2 })).toBeVisible();

  await page.getByRole("button", { name: "Save task" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "changed since you opened it" }),
  ).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue(`${title} mine`);
  await page.getByRole("button", { name: "Save as a new task" }).click();
  await expect(card(page, `${title} mine (my version)`)).toBeVisible();
});

test("unsaved task edits ask before leaving", async ({ page }) => {
  const title = `Guard ${unique()}`;
  await page.goto("/board");
  await addTask(page, title);
  await card(page, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  await page
    .getByRole("dialog", { name: /^Task T-/ })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page.getByLabel("Title").fill(`${title} changed`);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Library" })
    .click();
  const dialog = page.getByRole("alertdialog", { name: "Discard changes?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Title")).toHaveValue(`${title} changed`);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("dialog", { name: /^Task T-/ })).toHaveCount(0);
});

test("the list view filters, sorts and opens the same panel", async ({ page }) => {
  const id = unique();
  const [a, b] = [`Zeta ${id}`, `Alpha ${id}`];
  await page.goto("/board");
  await addTask(page, a);
  await addTask(page, b, "To do");
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  const table = page.getByRole("table", { name: "All tasks" });
  await page.getByLabel("Search tasks").fill(id);
  await expect(table.getByRole("row")).toHaveCount(3); // header + two
  await table.getByRole("button", { name: "Task", exact: true }).click();
  await expect(table.getByRole("row").nth(1)).toContainText(b);
  await table.getByRole("button", { name: "Task", exact: true }).click();
  await expect(table.getByRole("row").nth(1)).toContainText(a);
  await page.getByLabel("Column").selectOption("todo");
  await expect(table.getByRole("row")).toHaveCount(2);
  await table.getByRole("button", { name: /^View T-/ }).click();
  await expect(page.getByRole("dialog", { name: /^Task T-/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /^Task T-/ })).toHaveCount(0);
  // row delete shows the Undo toast
  await table.getByRole("button", { name: /^Delete T-/ }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(page.locator("tr[data-task-id] .lnk:focus, [data-board-heading]:focus")).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(table.getByRole("row")).toHaveCount(2);
});

test("n opens the Inbox quick-add and Esc closes the task panel", async ({ page }) => {
  const title = `Keys ${unique()}`;
  await page.goto("/board");
  await page.getByRole("heading", { name: "Board", level: 1 }).click();
  await page.keyboard.press("n");
  const input = page.getByLabel("New task in Inbox");
  await expect(input).toBeFocused();
  await input.fill(title);
  await input.press("Enter");
  await expect(card(page, title)).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await card(page, title)
    .getByRole("button", { name: /^Open T-/ })
    .click();
  await expect(page.getByRole("dialog", { name: /^Task T-/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /^Task T-/ })).toHaveCount(0);
  await expect(card(page, title).getByRole("button", { name: /^Open T-/ })).toBeFocused();
});

test.describe("accessibility", () => {
  test("axe finds no violations on the Board and the task panel", async ({ page }) => {
    const title = `Axe ${unique()}`;
    await page.goto("/board");
    await addTask(page, title);
    await addTask(page, `Other ${title.slice(4)}`, "Doing");
    await expect(page.getByRole("heading", { name: "Board", level: 1 })).toBeVisible();
    const scan = () =>
      new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();

    expect((await scan()).violations).toEqual([]);

    await card(page, title)
      .getByRole("button", { name: /^Open T-/ })
      .click();
    await expect(page.getByRole("dialog", { name: /^Task T-/ })).toBeVisible();
    expect((await scan()).violations).toEqual([]);

    await page
      .getByRole("dialog", { name: /^Task T-/ })
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await expect(page.getByLabel("Title")).toBeVisible();
    expect((await scan()).violations).toEqual([]);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Close panel" }).click();

    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.getByRole("table", { name: "All tasks" })).toBeVisible();
    expect((await scan()).violations).toEqual([]);
  });
});

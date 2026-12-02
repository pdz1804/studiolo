import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. The data dir is shared by every
// test in the run, so each test uses names no other test can collide with and never asserts on
// global counts.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// The rail item reads "<name> <count>"; anchoring at the start skips the "Rename or delete" button.
const collectionButton = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("button", { name: new RegExp(`^${name} [0-9]+$`) });

async function createCollection(page: Page, name: string) {
  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByLabel("Collection name").fill(name);
  await page.getByRole("button", { name: "Create" }).click();
  const item = collectionButton(page, name);
  await expect(item).toBeVisible();
  await item.click();
}

test("collection, note, edit, search, delete, undo, trash restore", async ({ page }) => {
  const id = unique();
  const collection = `Học ${id}`;
  const title = `Nghiên cứu Đồng Nai ${id}`;
  await page.goto("/library");

  // create a collection and write a note into it
  await createCollection(page, collection);
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Tags, comma separated").fill("khoa-hoc, e2e");
  await page.getByLabel("Note, in Markdown").fill("Đại học Bách Khoa dạy **mạng nơ-ron**.");
  await page.getByRole("button", { name: "Save" }).click();

  const reader = page.getByRole("region", { name: "Note" });
  await expect(reader.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  await expect(reader.locator("strong", { hasText: "mạng nơ-ron" })).toBeVisible();
  const list = page.getByRole("region", { name: "Notes" });
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();

  // every field is reachable on the Details tab
  await reader.getByRole("tab", { name: "Details" }).click();
  await expect(reader.getByText("Written by", { exact: true })).toBeVisible();
  await expect(reader.getByText("#khoa-hoc", { exact: true })).toBeVisible();
  await reader.getByRole("tab", { name: /^Note$/ }).click();

  // edit
  await reader.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Note, in Markdown").fill("Đại học Bách Khoa dạy **học máy** và Đồng Nai.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(reader.locator("strong", { hasText: "học máy" })).toBeVisible();

  // search finds it with and without diacritics
  const box = page.getByRole("searchbox", { name: "Search notes" });
  await box.fill(`bach khoa ${id}`);
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  await box.fill(`Bách Khoa ${id}`);
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  await box.fill(`zzz-nothing-${id}`);
  await expect(list.getByText(/No note matches/)).toBeVisible();
  await box.fill("");
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();

  // delete, then undo from the toast
  await list.getByRole("button", { name: new RegExp(title) }).click();
  await reader.getByRole("button", { name: "Delete" }).click();
  await reader.getByRole("button", { name: "Move to Trash" }).click();
  await expect(page.getByRole("status")).toContainText("Undo with Ctrl+Z");
  await expect(list.getByRole("button", { name: new RegExp(title) })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();

  // delete again and restore from Trash
  await list.getByRole("button", { name: new RegExp(title) }).click();
  await reader.getByRole("button", { name: "Delete" }).click();
  await reader.getByRole("button", { name: "Move to Trash" }).click();
  await expect(list.getByRole("button", { name: new RegExp(title) })).toHaveCount(0);
  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "Trash" }).click();
  const row = page.getByRole("row", { name: new RegExp(title) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `Restore ${title}` }).click();
  await expect(row).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Library" })
    .click();
  await collectionButton(page, collection).click();
  await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();
});

test("Ctrl K finds a note and opens it", async ({ page }) => {
  const id = unique();
  const title = `Palette ${id}`;
  await page.goto("/library");
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Note, in Markdown").fill(`Tìm kiếm nhanh ${id}`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();

  await page.goto("/trash");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill(`tim kiem ${id}`);
  await page.getByRole("option", { name: new RegExp(title) }).click();
  await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
});

test("a stale edit shows the conflict message and reloads the newest version", async ({
  page,
  request,
}) => {
  const id = unique();
  const title = `Conflict ${id}`;
  await page.goto("/library");
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Note, in Markdown").fill("first version");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  // another writer changes the note while the editor is open
  const noteId = new URL(page.url()).searchParams.get("note");
  const current = await (
    await request.post("/api/actions/library.notes.get", { data: { id: noteId } })
  ).json();
  const other = await request.post("/api/actions/library.notes.update", {
    data: { id: noteId, expected_hash: current.content_hash, body: "changed elsewhere" },
  });
  expect(other.status()).toBe(200);

  await page.getByLabel("Note, in Markdown").fill("my stale edit");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("changed since you opened it");
  await page.getByRole("button", { name: "Reload latest" }).click();
  await expect(
    page.getByRole("region", { name: "Note" }).getByText("changed elsewhere"),
  ).toBeVisible();
});

test("the real app refuses to capture a loopback address and the status says it failed", async ({
  page,
}) => {
  await page.goto("/library");
  await page.getByLabel("Link to capture").fill("http://127.0.0.1:1/never");
  await page.getByRole("button", { name: "Capture" }).click();
  // One deterministic outcome: the submit is accepted, then the fetch guard fails the snapshot.
  await expect(page.getByRole("status")).toContainText("Capturing");
  const strip = page.getByRole("list", { name: "Captures in progress" });
  await expect(strip.getByTestId("capture-state")).toContainText("failed", { timeout: 15_000 });
  await expect(page.getByRole("banner").getByRole("link", { name: /^To review/ })).toContainText(
    "0",
  );
});

test("keyboard: after Delete focus moves to the next note and Ctrl+Z undoes it", async ({
  page,
}) => {
  const id = unique();
  const first = `Focus A ${id}`;
  const second = `Focus B ${id}`;
  await page.goto("/library");
  for (const title of [first, second]) {
    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Title").fill(title);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  }
  const list = page.getByRole("region", { name: "Notes" });
  const reader = page.getByRole("region", { name: "Note" });
  await page.getByRole("searchbox", { name: "Search notes" }).fill(id);
  // wait for the debounced filter to apply, so the neighbour is a note of this test
  await expect(list.locator(".note-row")).toHaveCount(2);
  await list.getByRole("button", { name: new RegExp(second) }).click();
  await reader.getByRole("button", { name: "Delete" }).click();
  await reader.getByRole("button", { name: "Move to Trash" }).click();
  await expect(list.getByRole("button", { name: new RegExp(second) })).toHaveCount(0);
  await expect(list.getByRole("button", { name: new RegExp(first) })).toBeFocused();

  await page.keyboard.press("Control+z");
  await expect(list.getByRole("button", { name: new RegExp(second) })).toBeVisible();
  // Undo does not navigate: the reader still shows the empty state, and Open goes back.
  await expect(reader.getByText("Pick a note to read it.")).toBeVisible();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(reader.getByRole("heading", { name: second, level: 2 })).toBeVisible();
});

test("leaving the editor with unsaved changes asks first", async ({ page }) => {
  const id = unique();
  await page.goto("/library");
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Title").fill(`Guard ${id}`);
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Note, in Markdown").fill("words that are not saved yet");

  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "Trash" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Discard changes?" });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel("Note, in Markdown")).toHaveValue("words that are not saved yet");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "Trash" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();
});

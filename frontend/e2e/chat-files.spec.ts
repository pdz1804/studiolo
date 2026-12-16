import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

// Real backend and real upload, through the same proxy the app is served behind. No model is needed.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

test("a PDF attached in one chat can be opened and removed, and another chat does not show it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat");

  // No chat is open: the file starts one.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach a file" }).click();
  await (await chooser).setFiles({
    name: "bio-210-outline.pdf",
    mimeType: "application/pdf",
    buffer: PDF,
  });
  const workspace = page.getByRole("complementary", { name: "Workspace" });
  const link = workspace.getByRole("link", { name: "bio-210-outline.pdf" });
  await expect(link).toBeVisible();
  const tray = page.getByRole("list", { name: "Files being attached" });
  await expect(tray).toContainText("Added");
  const withFile = page.url();

  const download = page.waitForEvent("download");
  await link.click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("bio-210-outline.pdf");
  expect(await readFile(await saved.path())).toEqual(PDF);

  // A refusal says why, in the server's words.
  await page.locator('form input[type="file"]').setInputFiles({
    name: "recording.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("not a document"),
  });
  await expect(tray).toContainText("Not added");
  await expect(tray).toContainText("files can be attached");

  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(page).not.toHaveURL(withFile);
  await expect(workspace).toContainText("Files you attach to this chat will appear here.");
  await expect(page.getByText("bio-210-outline.pdf")).toHaveCount(0);

  await page.goto(withFile);
  await workspace.getByRole("button", { name: "Remove bio-210-outline.pdf" }).click();
  await expect(workspace).toContainText("Files you attach to this chat will appear here.");
  await page.reload();
  await expect(workspace).toContainText("Files you attach to this chat will appear here.");
  await expect(link).toHaveCount(0);
});

test("a chat deleted for good from Trash is gone, after a confirm", async ({ page }) => {
  await page.goto("/chat");
  const created = await page.evaluate(async () => {
    const res = await fetch("/api/actions/chat.threads.create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: "librarian", title: "Chat to purge" }),
    });
    return (await res.json()) as { id: string };
  });
  const fileUrl = await page.evaluate(async (id) => {
    const res = await fetch(`/api/chat/${id}/files?name=notes.txt`, {
      method: "POST",
      body: "hello",
    });
    const file = (await res.json()) as { id: string };
    await fetch("/api/actions/chat.threads.delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    return `/api/chat/${id}/files/${file.id}`;
  }, created.id);
  expect((await page.request.get(fileUrl)).status()).toBe(200);

  await page.goto("/trash");
  await page.getByRole("button", { name: "Delete Chat to purge forever" }).click();
  await expect(page.getByText("Its messages and files go too.")).toBeVisible();
  await page.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "deleted for good" })).toHaveCount(1);
  expect((await page.request.get(fileUrl)).status()).toBe(404);
});

test("a file dropped on the conversation, or pasted in the message box, is attached", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const message = page.getByRole("combobox", { name: "Message" });
  await expect(message).toBeVisible();
  const conversation = page.getByRole("region", { name: "Conversation" });
  const workspace = page.getByRole("complementary", { name: "Workspace" });

  const dropped = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["a,b"], "scores.csv", { type: "text/csv" }));
    return data;
  });
  await conversation.dispatchEvent("dragenter", { dataTransfer: dropped });
  await expect(page.getByText("Drop files to attach them to this chat")).toBeVisible();
  await conversation.dispatchEvent("drop", { dataTransfer: dropped });
  await expect(page.getByText("Drop files to attach them to this chat")).toHaveCount(0);
  await expect(workspace.getByRole("link", { name: "scores.csv" })).toBeVisible();

  await message.evaluate((box) => {
    const data = new DataTransfer();
    data.items.add(new File(["hello"], "pasted.txt", { type: "text/plain" }));
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await expect(workspace.getByRole("link", { name: "pasted.txt" })).toBeVisible();
});

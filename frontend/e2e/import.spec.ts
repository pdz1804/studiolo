import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test("imports a folder, shows counts and refused files, and skips a second import", async ({
  page,
}) => {
  const id = unique();
  const title = `Ghi chú nhập ${id}`;
  const folder = mkdtempSync(join(tmpdir(), "studiolo-import-"));
  try {
    const source = join(folder, "notes");
    mkdirSync(join(source, "sub"), { recursive: true });
    writeFileSync(
      join(source, "sub", `ghi-chu-${id}.md`),
      `---\ntitle: ${title}\ntags: [nhập, e2e]\n---\n\nNội dung **quan trọng** ${id}.\n`,
    );
    writeFileSync(join(source, "broken.md"), "---\n: [\n---\nBody");
    writeFileSync(join(source, "binary.md"), Buffer.from([0xff, 0xfe, 0xfa, 0x00]));

    await page.goto("/library");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import" }).click();
    await (await chooser).setFiles(source);

    const dialog = page.getByRole("dialog", { name: "Import notes" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Added 1 · Skipped 0");
    const issues = dialog.getByRole("list", { name: "Files not imported" });
    await expect(issues).toContainText("broken.md");
    await expect(issues).toContainText("front matter could not be read");
    await expect(issues).toContainText("binary.md");
    await expect(issues).toContainText("not valid UTF-8 text");

    const box = await dialog.boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + 4);
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Import" })).toBeFocused();
    const list = page.getByRole("region", { name: "Notes" });
    await expect(list.getByRole("button", { name: new RegExp(title) })).toBeVisible();

    const again = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import" }).click();
    await (await again).setFiles(source);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Added 0 · Skipped 1");
    await expect(issues).toContainText("broken.md");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

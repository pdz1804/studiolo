import { expect, type Page, test } from "@playwright/test";

type ConnectInfo = {
  command: string;
  argv: string[];
  install: "frozen" | "source";
  data_dir: string | null;
};

async function connectInfo(page: Page): Promise<ConnectInfo> {
  return page.evaluate(async () => {
    const res = await fetch("/api/actions/system.connect.info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw new Error(`could not read connect info: ${res.status}`);
    return res.json();
  });
}

test("copy gives a block with the full install path", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/settings/connect");
  const info = await connectInfo(page);

  await expect(page.getByRole("heading", { name: "Coding agents", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Claude Code/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const block = page.getByRole("region", { name: "Claude Code block" });
  await expect(block).toBeVisible();
  const shown = (await block.textContent()) ?? "";
  const fullPath =
    info.argv.find((part) => /^[A-Za-z]:[\\/]/.test(part) || part.startsWith("/")) ?? info.command;
  const escapedPath = JSON.stringify(fullPath).slice(1, -1);
  const hasPath = (text: string) => text.includes(fullPath) || text.includes(escapedPath);
  const normalize = (text: string) => text.replace(/\r\n/g, "\n");
  expect(fullPath.length).toBeGreaterThan(2);
  expect(hasPath(shown)).toBe(true);

  await page.getByRole("button", { name: "Copy block" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(normalize(copied)).toBe(normalize(shown));
  expect(hasPath(copied)).toBe(true);
  expect(JSON.parse(copied).mcpServers.studiolo.command).toBe(info.argv[0]);

  await page.getByLabel("Find a client").fill("codex");
  await page.getByRole("button", { name: /^Codex/ }).click();
  await expect(page.getByRole("heading", { name: "Codex", level: 3 })).toBeVisible();
  const codex = page.getByRole("region", { name: "Codex block" });
  const codexShown = (await codex.textContent()) ?? "";
  expect(codexShown).toContain("[mcp_servers.studiolo]");
  expect(hasPath(codexShown)).toBe(true);
  await page.getByRole("button", { name: "Copy block" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(normalize(await page.evaluate(() => navigator.clipboard.readText()))).toBe(
    normalize(codexShown),
  );
});

import { expect, type Page, test } from "@playwright/test";

// Real stack: the actual backend, the production build, no mocks. Appearance is one saved look shared
// by every screen, so each test restores the look it found even when an assertion fails.
test.describe.configure({ mode: "serial" });

const DEFAULT_LOOK = {
  theme: "oli",
  ink: "tim",
  title_font: "hand",
  text_font: "sans",
  text_size: "m",
  spacing: "c",
  grid_paper: "on",
};

type Look = typeof DEFAULT_LOOK;

async function readLook(page: Page): Promise<Look> {
  return page.evaluate(async () => {
    const res = await fetch("/api/actions/settings.appearance.get", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw new Error(`could not read appearance: ${res.status}`);
    return res.json();
  });
}

async function setLook(page: Page, look: Partial<Look>): Promise<void> {
  const status = await page.evaluate(async (body) => {
    const res = await fetch("/api/actions/settings.appearance.set", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.status;
  }, look);
  expect(status).toBe(200);
}

async function rootLook(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const style = getComputedStyle(root);
    const view = document.querySelector(".view");
    return {
      theme: root.dataset.theme,
      ink: root.dataset.ink,
      spacing: root.dataset.spacing,
      bg: style.getPropertyValue("--bg").trim(),
      surface: style.getPropertyValue("--surface").trim(),
      accent: style.getPropertyValue("--accent").trim(),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      viewBg: view ? getComputedStyle(view).backgroundColor : null,
    };
  });
}

async function padding(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`missing ${sel}`);
    const style = getComputedStyle(el);
    return {
      top: style.paddingTop,
      left: style.paddingLeft,
    };
  }, selector);
}

async function gap(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`missing ${sel}`);
    return getComputedStyle(el).rowGap;
  }, selector);
}

async function gotoMain(page: Page, label: string, path: string, nav = "Main") {
  await page
    .getByRole("navigation", { name: nav })
    .getByRole("link", { name: label, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${path}(\\?|$)`));
  await expect(page.getByRole("main")).not.toBeEmpty();
}

const SCREENS = [
  { label: "Library", path: "/library", nav: "Main" },
  { label: "Board", path: "/board", nav: "Main" },
  { label: "Chat", path: "/chat", nav: "Main" },
  { label: "Agents & skills", path: "/agents", nav: "Main" },
  { label: "Automations", path: "/automations", nav: "Main" },
  { label: "Trash", path: "/trash", nav: "More" },
  { label: "Settings", path: "/settings", nav: "More" },
] as const;

test("changing the theme restyles every screen at once and survives a restart", async ({
  page,
  context,
}) => {
  await page.goto("/settings/appearance");
  const original = await readLook(page);
  try {
    await setLook(page, DEFAULT_LOOK);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect.poll(async () => (await rootLook(page)).theme).toBe("oli");

    const saved = page.waitForResponse(
      (r) =>
        r.url().includes("/api/actions/settings.appearance.set") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Dark, for the evening/ }).click();
    await saved;

    // The settings screen itself changes at once, before any navigation or reload.
    const changed = await rootLook(page);
    expect(changed).toMatchObject({
      theme: "bang",
      bg: "#17251f",
      surface: "#1e3029",
      accent: "#bba9ff",
      bodyBg: "rgb(23, 37, 31)",
      viewBg: "rgb(23, 37, 31)",
    });

    // A page window marker proves the screens below change without a full page load.
    await page.evaluate(() => {
      (window as unknown as { lookMarker?: boolean }).lookMarker = true;
    });
    for (const screen of SCREENS) {
      await page
        .getByRole("navigation", { name: screen.nav })
        .getByRole("link", { name: screen.label, exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`${screen.path}(\\?|$)`));
      await expect(page.getByRole("main")).not.toBeEmpty();
      const look = await rootLook(page);
      expect(look, screen.path).toMatchObject({
        theme: "bang",
        bg: "#17251f",
        surface: "#1e3029",
        accent: "#bba9ff",
        bodyBg: "rgb(23, 37, 31)",
        viewBg: "rgb(23, 37, 31)",
      });
      expect(
        await page.evaluate(
          () => (window as unknown as { lookMarker?: boolean }).lookMarker === true,
        ),
        screen.path,
      ).toBe(true);
    }

    // A fresh app page (a restart) reads the saved look from the server again.
    const restarted = await context.newPage();
    try {
      await restarted.goto("/library");
      await expect.poll(async () => (await rootLook(restarted)).theme).toBe("bang");
      expect(await rootLook(restarted)).toMatchObject({
        theme: "bang",
        bodyBg: "rgb(23, 37, 31)",
        viewBg: "rgb(23, 37, 31)",
      });
    } finally {
      await restarted.close();
    }
  } finally {
    await setLook(page, original);
  }
});

test("Compact spacing tightens Library, Chat, Board, settings and plain pages", async ({
  page,
}) => {
  await page.goto("/settings/appearance");
  const original = await readLook(page);
  try {
    await setLook(page, DEFAULT_LOOK);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect.poll(async () => (await rootLook(page)).spacing).toBe("c");

    // Comfortable spacing on each layout.
    expect(await padding(page, ".settings-layout")).toEqual({ top: "28px", left: "32px" });
    expect(await gap(page, ".settings-layout")).toBe("14px");

    await gotoMain(page, "Trash", "/trash", "More");
    expect(await padding(page, ".plain-v")).toEqual({ top: "28px", left: "32px" });
    expect(await gap(page, ".plain-v")).toBe("14px");

    await gotoMain(page, "Library", "/library");
    expect(await padding(page, ".lib .rail")).toEqual({ top: "18px", left: "12px" });
    expect(await padding(page, ".lib .list-pane")).toEqual({ top: "18px", left: "18px" });
    expect(await gap(page, ".lib .list-pane")).toBe("12px");
    expect(await padding(page, ".lib .reader")).toEqual({ top: "22px", left: "28px" });

    await gotoMain(page, "Chat", "/chat");
    expect(await padding(page, ".chat .convo")).toEqual({ top: "20px", left: "28px" });
    expect(await padding(page, ".chat .rail")).toEqual({ top: "18px", left: "12px" });

    await gotoMain(page, "Board", "/board");
    expect(await padding(page, ".board")).toEqual({ top: "22px", left: "24px" });
    expect(await gap(page, ".board")).toBe("12px");

    // Choose Compact on Appearance; it saves and applies at once.
    await page.goto("/settings/appearance");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes("/api/actions/settings.appearance.set") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await saved;
    await expect.poll(async () => (await rootLook(page)).spacing).toBe("t");
    expect(await padding(page, ".settings-layout")).toEqual({ top: "18px", left: "22px" });
    expect(await gap(page, ".settings-layout")).toBe("8px");

    await gotoMain(page, "Trash", "/trash", "More");
    expect(await padding(page, ".plain-v")).toEqual({ top: "18px", left: "22px" });
    expect(await gap(page, ".plain-v")).toBe("8px");

    await gotoMain(page, "Library", "/library");
    expect(await padding(page, ".lib .rail")).toEqual({ top: "12px", left: "8px" });
    expect(await padding(page, ".lib .list-pane")).toEqual({ top: "12px", left: "12px" });
    expect(await gap(page, ".lib .list-pane")).toBe("8px");
    expect(await padding(page, ".lib .reader")).toEqual({ top: "14px", left: "18px" });

    await gotoMain(page, "Chat", "/chat");
    expect(await padding(page, ".chat .convo")).toEqual({ top: "14px", left: "18px" });
    expect(await padding(page, ".chat .rail")).toEqual({ top: "12px", left: "8px" });

    await gotoMain(page, "Board", "/board");
    expect(await padding(page, ".board")).toEqual({ top: "14px", left: "16px" });
    expect(await gap(page, ".board")).toBe("8px");
  } finally {
    await setLook(page, original);
  }
});

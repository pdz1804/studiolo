import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { AppearancePage, AppearanceSync, DEFAULT_LOOK, type Look } from "./appearance-page";

const ATTRIBUTES = [
  "data-theme",
  "data-ink",
  "data-title-font",
  "data-text-font",
  "data-text-size",
  "data-spacing",
  "data-grid-paper",
];

const CHOSEN: Look = {
  theme: "nga",
  ink: "xanh",
  title_font: "sans",
  text_font: "serif",
  text_size: "l",
  spacing: "t",
  grid_paper: "off",
};

afterEach(() => {
  vi.unstubAllGlobals();
  for (const attribute of ATTRIBUTES) {
    document.documentElement.removeAttribute(attribute);
  }
});

describe("AppearancePage", () => {
  it("shows the saved look, the live preview, and puts it on the page", async () => {
    stubApi({
      "settings.appearance.get": () => CHOSEN,
      "settings.appearance.set": (body) => body,
    });
    renderWithProviders(<AppearancePage />);

    expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
    const theme = screen.getByRole("region", { name: "Theme" });
    const nga = within(theme).getByRole("button", { name: /Giấy ngà/ });
    await waitFor(() => expect(nga).toHaveAttribute("aria-pressed", "true"));
    expect(
      within(screen.getByRole("region", { name: "Ink colour" })).getByRole("button", {
        name: "Blue",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByRole("region", { name: "Title font" })).getByRole("button", {
        name: "Plain",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByRole("region", { name: "Text font" })).getByRole("button", {
        name: "Book",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByRole("region", { name: "Text size" })).getByRole("button", {
        name: "Large",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByRole("region", { name: "Spacing" })).getByRole("button", {
        name: "Compact",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Quản lý ghi chú")).toBeInTheDocument();

    expect(document.documentElement).toHaveAttribute("data-theme", "nga");
    expect(document.documentElement).toHaveAttribute("data-ink", "xanh");
    expect(document.documentElement).toHaveAttribute("data-title-font", "sans");
    expect(document.documentElement).toHaveAttribute("data-text-font", "serif");
    expect(document.documentElement).toHaveAttribute("data-text-size", "l");
    expect(document.documentElement).toHaveAttribute("data-spacing", "t");
    expect(document.documentElement).toHaveAttribute("data-grid-paper", "off");
  });

  it("applies a choice at once and saves the whole look through the client", async () => {
    const calls = stubApi({
      "settings.appearance.get": () => DEFAULT_LOOK,
      "settings.appearance.set": (body) => body,
    });
    renderWithProviders(<AppearancePage />);
    const bang = await screen.findByRole("button", { name: /Bảng đen/ });
    await waitFor(() => expect(bang).toBeEnabled());

    fireEvent.click(bang);

    expect(document.documentElement).toHaveAttribute("data-theme", "bang");
    await waitFor(() =>
      expect(calls.find((call) => call.action === "settings.appearance.set")?.body).toEqual({
        ...DEFAULT_LOOK,
        theme: "bang",
      }),
    );
    expect(bang).toHaveAttribute("aria-pressed", "true");

    const plain = within(screen.getByRole("region", { name: "Title font" })).getByRole("button", {
      name: "Plain",
    });
    await waitFor(() => expect(plain).toBeEnabled());
    fireEvent.click(plain);
    expect(document.documentElement).toHaveAttribute("data-title-font", "sans");
  });

  it("keeps the preview beside the choices", async () => {
    stubApi({
      "settings.appearance.get": () => DEFAULT_LOOK,
      "settings.appearance.set": (body) => body,
    });
    renderWithProviders(<AppearancePage />);

    const preview = await screen.findByRole("region", { name: "Preview" });
    const controls = screen.getByRole("region", { name: "Theme" }).closest(".appearance-controls");
    expect(preview.parentElement).toHaveClass("appearance-layout");
    expect(controls?.parentElement).toBe(preview.parentElement);
    expect(within(preview).getByText("Quản lý ghi chú")).toBeInTheDocument();
  });

  it("goes back to the original look", async () => {
    const calls = stubApi({
      "settings.appearance.get": () => CHOSEN,
      "settings.appearance.set": (body) => body,
    });
    renderWithProviders(<AppearancePage />);
    const reset = await screen.findByRole("button", { name: "Back to the original look" });
    await waitFor(() => expect(reset).toBeEnabled());

    fireEvent.click(reset);

    expect(document.documentElement).toHaveAttribute("data-theme", "oli");
    await waitFor(() =>
      expect(calls.find((call) => call.action === "settings.appearance.set")?.body).toEqual(
        DEFAULT_LOOK,
      ),
    );
  });
});

describe("AppearanceSync", () => {
  it("restores the saved look on any screen", async () => {
    stubApi({ "settings.appearance.get": () => CHOSEN });
    renderWithProviders(<AppearanceSync />);
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "nga"));
    expect(document.documentElement).toHaveAttribute("data-grid-paper", "off");
  });
});

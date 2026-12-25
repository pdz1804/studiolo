import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { Palette } from "./palette";

afterEach(() => vi.unstubAllGlobals());

const routes = {
  "library.collections.list": () => ({ collections: [], unfiled_count: 0 }),
  "chat.threads.create": () => ({ id: "t-new" }),
  "chat.threads.list": () => ({ threads: [], trashed: [] }),
};

describe("Palette chat and agent entries", () => {
  it("offers New chat, Open Chat and Open Agents", async () => {
    stubApi(routes);
    renderWithProviders(<Palette open onClose={() => {}} />);
    const box = await screen.findByRole("combobox");
    fireEvent.change(box, { target: { value: "chat" } });
    expect(await screen.findByText("New chat")).toBeInTheDocument();
    expect(screen.getByText("Open Chat")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "agents" } });
    expect(await screen.findByText("Open Agents")).toBeInTheDocument();
  });

  it("starts a chat with the everyday assistant when New chat is chosen", async () => {
    const calls = stubApi(routes);
    const closed = vi.fn();
    renderWithProviders(<Palette open onClose={closed} />);
    fireEvent.click(await screen.findByRole("button", { name: /New chat/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "chat.threads.create")?.body).toEqual({
        agent_id: "studiolo",
      }),
    );
    expect(closed).toHaveBeenCalled();
  });

  it("opens the guides in a new window with no opener when Open Help is chosen", async () => {
    stubApi(routes);
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const closed = vi.fn();
    renderWithProviders(<Palette open onClose={closed} />);
    const box = await screen.findByRole("combobox");
    fireEvent.change(box, { target: { value: "help" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(open).toHaveBeenCalledWith(
      "https://pdz1804.github.io/studiolo/",
      "_blank",
      "noopener,noreferrer",
    );
    expect(closed).toHaveBeenCalled();
  });
});

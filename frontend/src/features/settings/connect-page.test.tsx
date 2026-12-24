import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { buildAgentClients } from "./agent-clients";
import { ConnectPage } from "./connect-page";

const EXE = "C:\\Program Files\\Studiolo\\studiolo.exe";

const FROZEN = {
  command: EXE,
  argv: [EXE],
  install: "frozen",
  data_dir: null,
};

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

function clientButton(name: string): HTMLElement {
  const list = screen.getByRole("list", { name: "Clients" });
  const button = within(list).getByText(name).closest("button");
  if (!button) throw new Error(`missing client button for ${name}`);
  return button;
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("ConnectPage", () => {
  it("shows a selected client with where its block goes, a check and a docs link", async () => {
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    expect(
      await screen.findByRole("heading", { name: "Coding agents", level: 2 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Claude Code", level: 3 }),
    ).toBeInTheDocument();
    const detail = screen.getByRole("region", { name: "Claude Code" });
    expect(within(detail).getByText("Tested")).toBeInTheDocument();
    expect(within(detail).getByText("Tested on this machine")).toBeInTheDocument();
    expect(within(detail).getByRole("link", { name: "Claude Code documentation" })).toHaveAttribute(
      "href",
      "https://code.claude.com/docs/en/mcp",
    );
    expect(within(detail).getByText(/read on 2026-12-22/)).toBeInTheDocument();

    const block = screen.getByRole("region", { name: "Claude Code block" });
    const parsed = JSON.parse(block.textContent ?? "");
    expect(parsed.mcpServers.studiolo.command).toBe(EXE);

    fireEvent.click(clientButton("Codex"));
    expect(await screen.findByRole("heading", { name: "Codex", level: 3 })).toBeInTheDocument();
    const codex = screen.getByRole("region", { name: "Codex block" }).textContent ?? "";
    expect(codex).toContain("[mcp_servers.studiolo]");
    expect(codex).toContain(JSON.stringify(EXE));
  });

  it("numbers the three setup sections and links to approvals", async () => {
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    expect(
      await screen.findByRole("heading", { name: "1. Open the config file" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2. Paste this block" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "3. Check that it worked" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Waiting for your approval" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open approvals" })).toHaveAttribute("href", "/today");
  });

  it("filters the client list by search", async () => {
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    const search = await screen.findByLabelText("Find a client");
    const list = screen.getByRole("list", { name: "Clients" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "5 more" })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "codex" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByRole("button", { name: /^Codex/ })).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /Claude Code/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /more$/ })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "no such client" } });
    expect(within(list).queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("No client matches.")).toBeInTheDocument();
  });

  it("copies the selected block with the full install path", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    const copy = await screen.findByRole("button", { name: "Copy block" });
    fireEvent.click(copy);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(JSON.parse(copied).mcpServers.studiolo).toEqual({ command: EXE, args: ["mcp"] });
    expect(copied).toBe(screen.getByRole("region", { name: "Claude Code block" }).textContent);
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    fireEvent.click(clientButton("Cursor"));
    const detail = await screen.findByRole("region", { name: "Cursor" });
    expect(within(detail).getByText("Not tested here")).toBeInTheDocument();
    expect(within(detail).getByText(/not tested here$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy block" })).toBeInTheDocument();
  });

  it("gives every client a block and a copy button", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    await screen.findByLabelText("Find a client");
    const clients = buildAgentClients({ command: EXE, dataFolder: null });
    expect(clients.length).toBeGreaterThan(5);
    fireEvent.click(screen.getByRole("button", { name: `${clients.length - 5} more` }));
    let copies = 0;
    for (const client of clients) {
      fireEvent.click(clientButton(client.name));
      expect(
        await screen.findByRole("heading", { name: client.name, level: 3 }),
      ).toBeInTheDocument();
      const block = screen.getByRole("region", { name: `${client.name} block` });
      expect(block.textContent).toBe(client.block);
      fireEvent.click(screen.getByRole("button", { name: "Copy block" }));
      copies += 1;
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(copies));
      expect(writeText.mock.calls[copies - 1]?.[0]).toBe(client.block);
      expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    }
  });

  it("shows and copies the coding-session lesson command and block", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    expect(
      await screen.findByRole("heading", { name: "Coding-session lessons", level: 3 }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/no automatic end-of-session capture/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/never edits your agent's config files/i)).toBeInTheDocument();
    const command = screen.getByRole("region", { name: "Coding-session lesson command" });
    expect(command.textContent).toBe(`'${EXE}' agent tools`);
    const block = screen.getByRole("region", { name: "Coding-session lesson block" });
    expect(block.textContent).toContain("agent call library.draft --input");
    expect(block.textContent).toContain("Leave out secrets");
    expect(block.textContent).toContain("There is no automatic end-of-session capture");

    const lesson = screen.getByRole("region", { name: "Coding-session lessons" });
    fireEvent.click(within(lesson).getByRole("button", { name: "Copy command" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toBe(`'${EXE}' agent tools`);
    expect(within(lesson).getByRole("button", { name: "Copied" })).toBeInTheDocument();

    fireEvent.click(within(lesson).getByRole("button", { name: "Copy lesson block" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1]?.[0]).toBe(block.textContent);
  });

  it("reports clipboard failures for both lesson copy buttons", async () => {
    const writeText = vi.fn(async () => Promise.reject(new Error("denied")));
    stubClipboard(writeText);
    stubApi({ "system.connect.info": () => FROZEN });
    renderWithProviders(<ConnectPage />);

    const lesson = await screen.findByRole("region", { name: "Coding-session lessons" });
    const failure = "Could not reach the clipboard. Select the text and copy it by hand.";
    fireEvent.click(within(lesson).getByRole("button", { name: "Copy command" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(failure)).toBeInTheDocument();
    expect(within(lesson).getByRole("button", { name: "Copy command" })).toBeInTheDocument();

    fireEvent.click(within(lesson).getByRole("button", { name: "Copy lesson block" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByText(failure)).toHaveLength(2));
    expect(within(lesson).getByRole("button", { name: "Copy lesson block" })).toBeInTheDocument();
  });

  it("reports a connect info error", async () => {
    stubApi({
      "system.connect.info": () => problem(400, "unavailable", "connect info unavailable"),
    });
    renderWithProviders(<ConnectPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("connect info unavailable");
  });
});

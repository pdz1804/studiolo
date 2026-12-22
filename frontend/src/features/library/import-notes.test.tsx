import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/api-stub";
import { ImportNotes } from "./import-notes";

afterEach(() => vi.unstubAllGlobals());

function file(path: string, content = "# note"): File {
  const name = path.split("/").at(-1) ?? path;
  const value = new File([content], name, { type: "text/markdown" });
  Object.defineProperty(value, "webkitRelativePath", { value: path });
  return value;
}

function imported(path: string, title = "Note") {
  return {
    imported: [{ path, id: "11111111-aaaa-bbbb-cccc-000000000001", title }],
    skipped: 0,
    problems: [],
  };
}

async function pick(files: File[]) {
  await screen.findByRole("button", { name: "Import" });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input missing");
  Object.defineProperty(input, "files", { configurable: true, value: files });
  fireEvent.change(input);
}

type Answer = () => unknown;

function stubImport(answers: Record<string, Answer>) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.searchParams.get("path") ?? "";
      asked.push(path);
      const handler = answers[path];
      if (!handler) return Response.json({ detail: `unexpected ${path}` }, { status: 500 });
      const value = await handler();
      return value instanceof Response ? value : Response.json(value);
    }),
  );
  return asked;
}

describe("ImportNotes", () => {
  it("imports Markdown files and lists added, skipped and refused files", async () => {
    const asked = stubImport({
      "good.md": () => imported("good.md", "Good"),
      "copy.md": () => ({ imported: [], skipped: 1, problems: [] }),
      "broken.md": () => ({
        imported: [],
        skipped: 0,
        problems: [{ path: "broken.md", reason: "invalid_frontmatter" }],
      }),
    });
    renderWithProviders(<ImportNotes />);
    await pick([
      file("Notes/good.md"),
      file("Notes/copy.md"),
      file("Notes/broken.md"),
      file("Notes/photo.png"),
      file("Notes/.obsidian/config.md"),
    ]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 1 · Skipped 1"));
    const issues = within(dialog).getByRole("list", { name: "Files not imported" });
    expect(within(issues).getByText("broken.md")).toBeInTheDocument();
    expect(issues).toHaveTextContent("front matter could not be read");
    expect(asked).toEqual(["good.md", "copy.md", "broken.md"]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("makes paths relative to the chosen folder, even when its name starts with a dot", async () => {
    const asked = stubImport({
      "a.md": () => imported("a.md", "A"),
      "sub/b.md": () => imported("sub/b.md", "B"),
    });
    renderWithProviders(<ImportNotes />);
    await pick([file(".notes/a.md"), file("Notes/sub/b.md")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 2 · Skipped 0"));
    expect(asked).toEqual(["a.md", "sub/b.md"]);
  });

  it("shows why a file could not be imported when its request fails", async () => {
    stubImport({
      "fail.md": () =>
        Response.json(
          {
            type: "urn:studiolo:error:internal_error",
            title: "internal_error",
            status: 500,
            detail: "disk full",
            code: "internal_error",
          },
          { status: 500 },
        ),
    });
    renderWithProviders(<ImportNotes />);
    await pick([file("Notes/fail.md")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 0 · Skipped 0"));
    expect(dialog).toHaveTextContent("fail.md");
    expect(dialog).toHaveTextContent("disk full");
  });

  it("shows progress, disables Import and ignores another pick while importing", async () => {
    let release: (value: unknown) => void = () => {};
    const pending = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const asked = stubImport({
      "first.md": () => pending,
      "second.md": () => ({ imported: [], skipped: 0, problems: [] }),
    });
    renderWithProviders(<ImportNotes />);
    await pick([file("Notes/first.md")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() =>
      expect(within(dialog).getByRole("status")).toHaveTextContent("Importing 0 of 1…"),
    );
    const importButton = screen.getByRole("button", { name: "Import" });
    expect(importButton).toBeDisabled();

    await pick([file("Notes/second.md")]);
    expect(asked).toEqual(["first.md"]);

    release(imported("first.md", "First"));
    await waitFor(() => expect(dialog).toHaveTextContent("Added 1 · Skipped 0"));
    expect(asked).toEqual(["first.md"]);
    expect(importButton).toBeEnabled();
  });

  it("refuses files past the folder size limit without uploading them", async () => {
    const first = file("Notes/first-big.md");
    const second = file("Notes/second-big.md");
    Object.defineProperty(first, "size", { value: 30 * 1024 * 1024 });
    Object.defineProperty(second, "size", { value: 30 * 1024 * 1024 });
    const asked = stubImport({
      "first-big.md": () => imported("first-big.md", "Big"),
    });
    renderWithProviders(<ImportNotes />);
    await pick([first, second]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 1 · Skipped 0"));
    expect(asked).toEqual(["first-big.md"]);
    expect(dialog).toHaveTextContent("second-big.md");
    expect(dialog).toHaveTextContent("the folder is over the import size limit");
  });

  it("still shows the report and Close when refreshing the Library fails", async () => {
    stubImport({ "good.md": () => imported("good.md", "Good") });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.spyOn(client, "invalidateQueries").mockRejectedValue(new Error("offline"));
    render(
      <QueryClientProvider client={client}>
        <ImportNotes />
      </QueryClientProvider>,
    );
    await pick([file("Notes/good.md")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 1 · Skipped 0"));
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("could not refresh");
  });

  it("returns focus to Import when the report is closed", async () => {
    stubImport({ "good.md": () => imported("good.md", "Good") });
    renderWithProviders(<ImportNotes />);
    await pick([file("Notes/good.md")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() => expect(dialog).toHaveTextContent("Added 1 · Skipped 0"));
    const close = within(dialog).getByRole("button", { name: "Close" });
    close.focus();
    expect(close).toHaveFocus();
    fireEvent.click(close);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Import" })).toHaveFocus();
  });

  it("says when the chosen folder has no Markdown files", async () => {
    const asked = stubImport({});
    renderWithProviders(<ImportNotes />);
    await pick([file("Notes/photo.png")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() =>
      expect(dialog).toHaveTextContent("No Markdown files found in that folder."),
    );
    expect(dialog).not.toHaveTextContent("Added 0 · Skipped 0");
    expect(asked).toEqual([]);
  });
});

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
      const value = handler();
      return value instanceof Response ? value : Response.json(value);
    }),
  );
  return asked;
}

describe("ImportNotes", () => {
  it("imports Markdown files and lists added, skipped and refused files", async () => {
    const asked = stubImport({
      "Notes/good.md": () => ({
        imported: [
          {
            path: "Notes/good.md",
            id: "11111111-aaaa-bbbb-cccc-000000000001",
            title: "Good",
          },
        ],
        skipped: 0,
        problems: [],
      }),
      "Notes/copy.md": () => ({ imported: [], skipped: 1, problems: [] }),
      "Notes/broken.md": () => ({
        imported: [],
        skipped: 0,
        problems: [{ path: "Notes/broken.md", reason: "invalid_frontmatter" }],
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
    expect(within(issues).getByText("Notes/broken.md")).toBeInTheDocument();
    expect(issues).toHaveTextContent("front matter could not be read");
    expect(asked).toEqual(["Notes/good.md", "Notes/copy.md", "Notes/broken.md"]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows why a file could not be imported when its request fails", async () => {
    stubImport({
      "Notes/fail.md": () =>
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
    expect(dialog).toHaveTextContent("Notes/fail.md");
    expect(dialog).toHaveTextContent("disk full");
  });

  it("says when the chosen folder has no Markdown files", async () => {
    const asked = stubImport({});
    renderWithProviders(<ImportNotes />);
    await pick([file("Notes/photo.png")]);

    const dialog = await screen.findByRole("dialog", { name: "Import notes" });
    await waitFor(() =>
      expect(dialog).toHaveTextContent("No Markdown files found in that folder."),
    );
    expect(asked).toEqual([]);
  });
});

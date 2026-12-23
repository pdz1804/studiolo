import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emptyCollections,
  noteDetail,
  problem,
  renderWithProviders,
  stubApi,
} from "../../test/api-stub";
import { NoteReader } from "./note-reader";

afterEach(() => vi.unstubAllGlobals());

const ID = "11111111-aaaa-bbbb-cccc-000000000001";

function routes(extra: Record<string, (body: unknown) => unknown> = {}) {
  return {
    "library.collections.list": () => emptyCollections,
    "library.notes.get": () => noteDetail(),
    ...extra,
  };
}

describe("NoteReader", () => {
  it("renders the note as Markdown with Note, Details and History tabs", async () => {
    stubApi(routes());
    const onChange = vi.fn();
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={onChange} />);
    expect(await screen.findByRole("heading", { name: "Plain note", level: 2 })).toBeVisible();
    expect(screen.getByText("world").tagName).toBe("STRONG");
    expect(screen.getByRole("tab", { name: /History/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(onChange).toHaveBeenCalledWith({ tab: "details" });
  });

  it("Details shows every stored field", async () => {
    stubApi(
      routes({
        "library.notes.get": () =>
          noteDetail({
            tainted: true,
            source_url: "https://example.org/a",
            source: {
              id: "snap-1",
              url: "https://example.org/a",
              final_url: null,
              title: "Example page",
              attribution: null,
              sha256: "abcdef0123456789abcdef",
              fetched_at: "2026-12-01T07:00:00.000Z",
              untrusted: true,
            },
            author: "distiller",
          }),
      }),
    );
    renderWithProviders(<NoteReader search={{ note: ID, tab: "details" }} onChange={vi.fn()} />);
    const fields = await screen.findByLabelText("All fields");
    for (const label of [
      "ID",
      "Status",
      "Collection",
      "Tags",
      "Source",
      "Snapshot",
      "Captured",
      "Created",
      "Updated",
      "Written by",
      "Untrusted",
      "Linked tasks",
      "File",
    ]) {
      expect(within(fields).getByText(label)).toBeInTheDocument();
    }
    expect(within(fields).getByText(ID)).toBeInTheDocument();
    expect(within(fields).getByText("distiller")).toBeInTheDocument();
    expect(within(fields).getByText("notes/plain-note.md")).toBeInTheDocument();
    expect(within(fields).getByText(/Yes\. Anything an agent suggests/)).toBeInTheDocument();
    // The source URL is shown as text, never as a live link.
    expect(within(fields).queryByRole("link")).toBeNull();
  });

  it("names an outside agent as the source of an untrusted note", async () => {
    stubApi(
      routes({
        "library.notes.get": () =>
          noteDetail({ tainted: true, writer: "outside_agent", author: "mcp" }),
      }),
    );
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={vi.fn()} />);
    expect(await screen.findByText("From an outside agent, untrusted")).toBeInTheDocument();
  });

  it("delete moves the note to Trash, Undo restores it without navigating, then Open goes back", async () => {
    const calls = stubApi(
      routes({
        "library.notes.delete": () => ({
          kind: "note",
          id: ID,
          deleted_at: "2026-12-02T10:00:00Z",
        }),
        "library.notes.restore": () => ({ id: ID }),
      }),
    );
    const onChange = vi.fn();
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={onChange} />);
    await screen.findByRole("heading", { name: "Plain note", level: 2 });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText(/Move this note to Trash/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

    // Only the message is announced; the Undo button is outside the live region.
    const live = await screen.findByRole("status");
    await waitFor(() =>
      expect(live).toHaveTextContent(
        '"Plain note" moved to Trash. Undo with Ctrl+Z or from Trash.',
      ),
    );
    expect(within(live).queryByRole("button")).toBeNull();
    expect(calls.some((c) => c.action === "library.notes.delete")).toBe(true);
    expect(onChange).toHaveBeenCalledWith({ note: undefined, tab: undefined, edit: undefined });
    onChange.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.notes.restore")?.body).toEqual({ id: ID }),
    );
    await waitFor(() => expect(live).toHaveTextContent('Restored "Plain note"'));
    expect(onChange).not.toHaveBeenCalled(); // Undo never navigates

    fireEvent.click(await screen.findByRole("button", { name: "Open" }));
    expect(onChange).toHaveBeenCalledWith({ note: ID });
  });

  it("focuses the neighbour even when the list drops the deleted row before it resolves", async () => {
    const nextId = "22222222-aaaa-bbbb-cccc-000000000002";
    const list = document.createElement("div");
    list.className = "note-list";
    const currentRow = document.createElement("button");
    currentRow.className = "note-row";
    currentRow.dataset.noteId = ID;
    const nextRow = document.createElement("button");
    nextRow.className = "note-row";
    nextRow.dataset.noteId = nextId;
    list.append(currentRow, nextRow);
    document.body.append(list);
    try {
      stubApi(
        routes({
          "library.notes.delete": () => {
            // A live refresh can drop the row while the delete request is still in flight.
            currentRow.remove();
            return { kind: "note", id: ID, deleted_at: "2026-12-02T10:00:00Z" };
          },
        }),
      );
      renderWithProviders(<NoteReader search={{ note: ID }} onChange={vi.fn()} />);
      await screen.findByRole("heading", { name: "Plain note", level: 2 });
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
      await waitFor(() => expect(nextRow).toHaveFocus());
    } finally {
      list.remove();
    }
  });

  it("Ctrl+Z undoes the delete when focus is not in a text field", async () => {
    const calls = stubApi(
      routes({
        "library.notes.delete": () => ({
          kind: "note",
          id: ID,
          deleted_at: "2026-12-02T10:00:00Z",
        }),
        "library.notes.restore": () => ({ id: ID }),
      }),
    );
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={vi.fn()} />);
    await screen.findByRole("heading", { name: "Plain note", level: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    await screen.findByRole("button", { name: "Undo" });
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(calls.some((c) => c.action === "library.notes.restore")).toBe(true));
  });

  it("Keep it cancels the delete without calling the API", async () => {
    const calls = stubApi(routes());
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={vi.fn()} />);
    await screen.findByRole("heading", { name: "Plain note", level: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByText(/Move this note to Trash/)).toBeNull();
    expect(calls.some((c) => c.action === "library.notes.delete")).toBe(false);
  });

  it("Duplicate opens the copy", async () => {
    stubApi(
      routes({
        "library.notes.duplicate": () => noteDetail({ id: "copy-id", title: "Plain note (copy)" }),
      }),
    );
    const onChange = vi.fn();
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={onChange} />);
    await screen.findByRole("heading", { name: "Plain note", level: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ note: "copy-id", tab: undefined }));
  });

  it("says plainly when the note no longer exists", async () => {
    stubApi(routes({ "library.notes.get": () => problem(404, "not_found", "No such note.") }));
    renderWithProviders(<NoteReader search={{ note: ID }} onChange={vi.fn()} />);
    expect(await screen.findByText("That note no longer exists.")).toBeInTheDocument();
  });
});

describe("NoteReader history", () => {
  it("restores an older version against the current hash", async () => {
    const version = (n: number) => ({
      version: n,
      title: `Title v${n}`,
      content_hash: `h${n}`,
      author: "user",
      reason: null,
      created: "2026-12-01T08:00:00.000Z",
    });
    const calls = stubApi(
      routes({
        "library.notes.get": () =>
          noteDetail({ content_hash: "h2", history: [version(2), version(1)] }),
        "library.notes.restore_version": () => noteDetail({ content_hash: "h3" }),
      }),
    );
    renderWithProviders(<NoteReader search={{ note: ID, tab: "history" }} onChange={vi.fn()} />);
    const versions = await screen.findByRole("list", { name: "Versions" });
    expect(within(versions).getAllByRole("button")).toHaveLength(1); // the current one has none
    fireEvent.click(screen.getByRole("button", { name: "Restore version 1" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.notes.restore_version")?.body).toEqual({
        id: ID,
        version: 1,
        expected_hash: "h2",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Restored v1 as a new version");
  });
});

describe("NoteReader edit", () => {
  it("saves with the hash it started from", async () => {
    const calls = stubApi(
      routes({
        "library.notes.update": () => noteDetail({ title: "Renamed", content_hash: "h2" }),
      }),
    );
    const onChange = vi.fn();
    renderWithProviders(<NoteReader search={{ note: ID, edit: true }} onChange={onChange} />);
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ edit: undefined }));
    expect(calls.find((c) => c.action === "library.notes.update")?.body).toMatchObject({
      id: ID,
      expected_hash: "hash-1",
      title: "Renamed",
    });
  });

  it("shows a clear conflict message and offers to reload the newest version", async () => {
    stubApi(
      routes({
        "library.notes.update": () =>
          problem(409, "conflict", "The note changed since it was read."),
      }),
    );
    const onChange = vi.fn();
    renderWithProviders(<NoteReader search={{ note: ID, edit: true }} onChange={onChange} />);
    const body = await screen.findByLabelText("Note, in Markdown");
    fireEvent.change(body, { target: { value: "my edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This note changed since you opened it");
    // the owner's text is still there until they choose to reload
    expect(screen.getByLabelText("Note, in Markdown")).toHaveValue("my edit");

    expect(within(alert).getByRole("button", { name: "Copy my text" })).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Save as a new note" })).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ edit: undefined }));
  });

  it("refuses an empty title without calling the API", async () => {
    const calls = stubApi(routes());
    renderWithProviders(<NoteReader search={{ note: ID, edit: true }} onChange={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A note needs a title.");
    expect(calls.some((c) => c.action === "library.notes.update")).toBe(false);
  });
});

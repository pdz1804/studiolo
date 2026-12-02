import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noteDetail, renderWithProviders, stubApi } from "../../test/api-stub";
import { NoteDetails } from "../library/note-details";

afterEach(() => vi.unstubAllGlobals());

describe("a note's linked tasks", () => {
  it("lists the tasks that use the note, as links into the Board", async () => {
    stubApi({});
    const note = noteDetail({
      linked_tasks: [{ id: "t-1", ref: "T-0117", title: "Pin the model", column: "todo" }],
    });
    renderWithProviders(<NoteDetails note={note as never} collectionName="Unfiled" />);
    const link = await screen.findByRole("link", { name: /T-0117/ });
    expect(link).toHaveTextContent("Pin the model");
    expect(link.getAttribute("href")).toContain("/board");
    expect(link.getAttribute("href")).toContain("task=t-1");
  });

  it("says so when no task uses the note, and can start one from it", async () => {
    const calls = stubApi({
      "board.tasks.create": () => ({ id: "t-9", ref: "T-0009" }),
    });
    renderWithProviders(<NoteDetails note={noteDetail() as never} collectionName="Unfiled" />);
    expect(await screen.findByText("None yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Make a task from this note" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "board.tasks.create")?.body).toEqual({
        title: "Act on: Plain note",
        note_ids: ["11111111-aaaa-bbbb-cccc-000000000001"],
      }),
    );
  });
});

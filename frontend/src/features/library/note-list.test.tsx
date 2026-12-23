import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyCollections, noteSummary, renderWithProviders, stubApi } from "../../test/api-stub";
import { NoteList } from "./note-list";

afterEach(() => vi.unstubAllGlobals());

describe("NoteList", () => {
  it("shows titles, snippets, tags and the untrusted source marker", async () => {
    stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.list": () => ({
        total: 3,
        notes: [
          noteSummary({ title: "Phở bò tái", snippet: "Nước dùng trong" }),
          noteSummary({
            id: "22222222-aaaa-bbbb-cccc-000000000002",
            title: "From a page",
            tainted: true,
            writer: "app_agent",
            snippet: "",
          }),
          noteSummary({
            id: "22222222-aaaa-bbbb-cccc-000000000003",
            title: "From an agent",
            tainted: true,
            writer: "outside_agent",
            snippet: "",
          }),
        ],
      }),
    });
    renderWithProviders(<NoteList search={{}} onChange={vi.fn()} />);
    expect(await screen.findByText("Phở bò tái")).toBeInTheDocument();
    expect(screen.getByText("Nước dùng trong")).toBeInTheDocument();
    expect(screen.getAllByText(/#ml/)).toHaveLength(3);
    expect(screen.getByText("From the web")).toBeInTheDocument();
    expect(screen.getByText("From an outside agent")).toBeInTheDocument();
  });

  it("asks the API with the URL state and opens a note on click", async () => {
    const calls = stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.list": () => ({ total: 1, notes: [noteSummary()] }),
    });
    const onChange = vi.fn();
    renderWithProviders(
      <NoteList search={{ tag: "ml", sort: "title", q: "pho" }} onChange={onChange} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Plain note/ }));
    expect(onChange).toHaveBeenCalledWith({
      note: "11111111-aaaa-bbbb-cccc-000000000001",
      tab: undefined,
      edit: undefined,
    });
    const listCall = calls.find((c) => c.action === "library.notes.list");
    expect(listCall?.body).toMatchObject({ tag: "ml", sort: "title", direction: "asc", q: "pho" });
  });

  it("explains an empty search and says diacritics are ignored", async () => {
    stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.list": () => ({ total: 0, notes: [] }),
    });
    renderWithProviders(<NoteList search={{ q: "zzz" }} onChange={vi.fn()} />);
    expect(await screen.findByText(/No note matches "zzz"/)).toBeInTheDocument();
    expect(screen.getByText(/ignores Vietnamese diacritics/)).toBeInTheDocument();
  });

  it("shows the API problem instead of an empty list when loading fails", async () => {
    stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.list": () =>
        Response.json(
          {
            type: "x",
            title: "t",
            status: 500,
            detail: "index is rebuilding",
            code: "internal_error",
          },
          { status: 500 },
        ),
    });
    renderWithProviders(<NoteList search={{}} onChange={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("index is rebuilding");
  });

  it("says when the list is cut off at the page size", async () => {
    stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.list": () => ({ total: 450, notes: [noteSummary()] }),
    });
    renderWithProviders(<NoteList search={{}} onChange={vi.fn()} />);
    expect(await screen.findByText(/Showing the first 1 of 450 notes/)).toBeInTheDocument();
  });
});

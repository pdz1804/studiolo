import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyCollections, problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { CaptureProvider } from "../capture/capture-context";
import { ReviewInbox } from "./review-inbox";

afterEach(() => vi.unstubAllGlobals());

const ID_1 = "11111111-aaaa-bbbb-cccc-000000000001";
const ID_2 = "11111111-aaaa-bbbb-cccc-000000000002";

const draft = (over: Record<string, unknown> = {}) => ({
  id: ID_1,
  status: "pending",
  title: "Docker volumes",
  body: "Hello **world**",
  tags: ["docker", "storage"],
  source_url: "https://example.org/a",
  snapshot_id: "snap-1",
  run_id: null,
  author: "agent:x",
  writer: "app_agent",
  tainted: true,
  created: "2026-12-02T08:00:00Z",
  decided_at: null,
  note_id: null,
  questions: ["What keeps a named volume after its container is removed?"],
  claims: [],
  ...over,
});

const source = {
  snapshot_id: "snap-1",
  url: "https://example.org/a",
  final_url: "https://example.org/final",
  title: "The page title",
  content: "Stored page text from the snapshot.",
  untrusted: true,
};

const accepted = (id: string, title: string) => ({
  item: draft({ id, title, status: "accepted" }),
  note: {
    id: "note-1",
    title,
    path: "notes/note.md",
    status: "accepted",
    tainted: true,
    writer: "app_agent",
    tags: [],
    collection_id: null,
    source_url: null,
    snippet: "",
    created: "2026-12-02T08:00:00Z",
    updated: "2026-12-02T08:00:00Z",
  },
});

function Harness({
  selected,
  onOpenNote,
}: {
  selected?: string;
  onOpenNote?: (id: string) => void;
}) {
  const [current, setCurrent] = useState<string | undefined>(selected);
  return (
    <CaptureProvider>
      <ReviewInbox
        selected={current}
        onSelect={setCurrent}
        onOpenNote={onOpenNote ?? (() => undefined)}
      />
    </CaptureProvider>
  );
}

function renderInbox(selected?: string, onOpenNote?: (id: string) => void) {
  return renderWithProviders(<Harness selected={selected} onOpenNote={onOpenNote} />);
}

function baseRoutes(over: Record<string, (body: unknown) => unknown> = {}) {
  return {
    "library.review.list": () => ({ items: [draft()], total: 1 }),
    "library.collections.list": () => emptyCollections,
    "capture.list": () => ({ captures: [], total: 0 }),
    "capture.source": () => source,
    ...over,
  };
}

describe("Inbox three panes", () => {
  it("shows the list, the stored source page and the draft side by side", async () => {
    const calls = stubApi(baseRoutes());
    renderInbox(ID_1);

    const list = await screen.findByRole("region", { name: "To review" });
    expect(
      await within(list).findByRole("heading", { name: /Drafts to check/ }),
    ).toBeInTheDocument();
    const draftPane = screen.getByRole("region", { name: "Draft" });
    const sourcePane = screen.getByRole("region", { name: "Source" });
    expect(
      await within(draftPane).findByRole("heading", { name: "Docker volumes" }),
    ).toBeInTheDocument();
    expect(
      await within(sourcePane).findByText("Stored page text from the snapshot."),
    ).toBeInTheDocument();
    expect(within(sourcePane).getByText("The page title")).toBeInTheDocument();
    expect(within(sourcePane).getByRole("link", { name: source.final_url })).toHaveAttribute(
      "href",
      source.final_url,
    );
    expect(within(sourcePane).getByText("From the web, untrusted")).toBeInTheDocument();
    expect(calls.find((call) => call.action === "capture.source")?.body).toEqual({
      snapshot_id: "snap-1",
    });

    expect(within(draftPane).getByRole("heading", { name: "Docker volumes" })).toBeInTheDocument();
    expect(within(draftPane).getByText("From the web, untrusted")).toBeInTheDocument();
    expect(
      within(draftPane).getByText(
        "Read it before accepting. Nothing here is a note until you accept it.",
      ),
    ).toBeInTheDocument();
    expect(within(draftPane).getByText(/Source: https:\/\/example\.org\/a/)).toBeInTheDocument();
    expect(within(draftPane).getByText(/snap-1/)).toBeInTheDocument();
    expect(within(draftPane).getByText("No agent run recorded")).toBeInTheDocument();
    expect(within(draftPane).getByLabelText("File into collection")).toHaveValue("");
    expect(within(draftPane).getByRole("button", { name: "Reject (R)" })).toBeInTheDocument();
    expect(within(draftPane).getByRole("button", { name: "Edit first (E)" })).toBeInTheDocument();
    expect(
      within(draftPane).getByRole("button", { name: "Accept and next (A)" }),
    ).toBeInTheDocument();
    expect(
      within(draftPane).getByText("What keeps a named volume after its container is removed?"),
    ).toBeInTheDocument();
    expect(within(draftPane).getByText("world")).toBeInTheDocument();
  });

  it("shows verified and flagged claim marks while keeping the full body and source", async () => {
    stubApi(
      baseRoutes({
        "library.review.list": () => ({
          items: [
            draft({
              body: "## Summary\n\nWhole body text stays here.",
              claims: [
                {
                  text: "A named volume keeps data",
                  quote: "A named volume keeps data.",
                  verified: true,
                },
                {
                  text: "Volumes are always shared",
                  quote: "Volumes are always shared.",
                  verified: false,
                },
                { text: "No quote claim", quote: null, verified: false },
              ],
            }),
          ],
          total: 1,
        }),
      }),
    );
    renderInbox(ID_1);
    const draftPane = await screen.findByRole("region", { name: "Draft" });
    const claims = await within(draftPane).findByRole("region", { name: "Claim checks" });
    expect(within(claims).getByText("Verified")).toBeInTheDocument();
    expect(within(claims).getAllByText("Flagged")).toHaveLength(2);
    expect(within(claims).getByText("A named volume keeps data")).toBeInTheDocument();
    expect(within(claims).getByText("Volumes are always shared")).toBeInTheDocument();
    expect(
      within(claims).getByText("This quote was not found in the stored source."),
    ).toBeInTheDocument();
    expect(
      within(claims).getByText("No quote from the source was given for this claim."),
    ).toBeInTheDocument();
    expect(within(draftPane).getByText("Whole body text stays here.")).toBeInTheDocument();
    const sourcePane = screen.getByRole("region", { name: "Source" });
    expect(
      await within(sourcePane).findByText("Stored page text from the snapshot."),
    ).toBeInTheDocument();
  });

  it("marks every claim flagged when the draft has no stored source", async () => {
    stubApi(
      baseRoutes({
        "library.review.list": () => ({
          items: [
            draft({
              snapshot_id: null,
              claims: [{ text: "A claim", quote: "A quote", verified: false }],
            }),
          ],
          total: 1,
        }),
      }),
    );
    renderInbox(ID_1);
    const draftPane = await screen.findByRole("region", { name: "Draft" });
    const claims = await within(draftPane).findByRole("region", { name: "Claim checks" });
    expect(within(claims).getByText("Flagged")).toBeInTheDocument();
    expect(within(claims).getByText("A quote")).toBeInTheDocument();
    expect(
      within(claims).getByText("There is no stored source to check this claim."),
    ).toBeInTheDocument();
  });

  it("shows no claim marks for a draft without stored claims", async () => {
    stubApi(baseRoutes());
    renderInbox(ID_1);
    const draftPane = await screen.findByRole("region", { name: "Draft" });
    await within(draftPane).findByRole("heading", { name: "Docker volumes", level: 2 });
    expect(within(draftPane).queryByRole("region", { name: "Claim checks" })).toBeNull();
  });

  it("renders stored page text as plain text, never HTML, and links only web addresses", async () => {
    const markup = '<img src="x" onerror="window.pwned=1"><b>bold</b>';
    stubApi(
      baseRoutes({
        "capture.source": () => ({
          ...source,
          url: "javascript:alert(1)",
          final_url: null,
          content: markup,
        }),
      }),
    );
    renderInbox(ID_1);
    const sourcePane = await screen.findByRole("region", { name: "Source" });
    expect(await within(sourcePane).findByText(markup)).toBeInTheDocument();
    expect(sourcePane.querySelector("img")).toBeNull();
    expect(sourcePane.querySelector("b")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
    expect(within(sourcePane).queryByRole("link")).toBeNull();
    expect(within(sourcePane).getByText("javascript:alert(1)")).toBeInTheDocument();
  });

  it("shows the run line when a draft records a run", async () => {
    stubApi(
      baseRoutes({
        "library.review.list": () => ({
          items: [draft({ run_id: "run-1", snapshot_id: null })],
          total: 1,
        }),
        "runs.get": () => ({
          id: "run-1",
          status: "succeeded",
          agent_id: "agent:distiller",
          steps: 2,
          started_at: "2026-12-02T07:59:00Z",
        }),
      }),
    );
    renderInbox(ID_1);
    expect(
      await screen.findByRole("heading", { name: "Docker volumes", level: 2 }),
    ).toBeInTheDocument();
    const draftPane = screen.getByRole("region", { name: "Draft" });
    expect(await within(draftPane).findByText(/succeeded/)).toBeInTheDocument();
    expect(within(draftPane).getByText(/2 steps/)).toBeInTheDocument();
    const sourcePane = screen.getByRole("region", { name: "Source" });
    expect(
      await within(sourcePane).findByText("No stored page for this draft."),
    ).toBeInTheDocument();
  });

  it("retries a failed source load", async () => {
    let fail = true;
    stubApi(
      baseRoutes({
        "capture.source": () =>
          fail ? problem(500, "internal_error", "snapshot read broke") : source,
      }),
    );
    renderInbox(ID_1);
    expect(
      await screen.findByRole("heading", { name: "Docker volumes", level: 2 }),
    ).toBeInTheDocument();
    const sourcePane = screen.getByRole("region", { name: "Source" });
    expect(await within(sourcePane).findByText("snapshot read broke")).toBeInTheDocument();
    fail = false;
    fireEvent.click(within(sourcePane).getByRole("button", { name: "Retry" }));
    expect(await within(sourcePane).findByText(source.content)).toBeInTheDocument();
  });

  it("shows the pending-approval state and stops shortcuts while approval waits", async () => {
    const calls = stubApi(
      baseRoutes({
        "library.review.accept": () =>
          Response.json(
            {
              status: "approval_required",
              approval_id: "approval-9",
              action: "library.review.accept",
            },
            { status: 202 },
          ),
      }),
    );
    renderInbox(ID_1);
    await screen.findByRole("heading", { name: "Docker volumes", level: 2 });
    fireEvent.keyDown(window, { key: "a" });
    expect(await screen.findByText("Waiting for your approval.")).toBeInTheDocument();
    expect(screen.getByText("approval-9")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept and next (A)" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject (R)" })).toBeNull();
    expect(calls.filter((call) => call.action === "library.review.accept")).toHaveLength(1);

    fireEvent.keyDown(window, { key: "r" });
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "e" });
    expect(calls.filter((call) => call.action === "library.review.accept")).toHaveLength(1);
    expect(calls.some((call) => call.action === "library.review.reject")).toBe(false);
    expect(screen.queryByRole("form", { name: "Edit draft" })).toBeNull();
  });
});

describe("Inbox editing and shortcuts", () => {
  it("E opens the edit panel and focuses the title without saving", async () => {
    const calls = stubApi(baseRoutes());
    renderInbox(ID_1);
    const row = await screen.findByRole("button", { name: /Docker volumes/ });
    row.focus();
    fireEvent.keyDown(row, { key: "e" });
    const form = await screen.findByRole("form", { name: "Edit draft" });
    const title = within(form).getByLabelText("Title");
    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveValue("Docker volumes");
    expect(within(form).getByLabelText("Body, in Markdown")).toHaveValue("Hello **world**");
    expect(within(form).getByLabelText("Tags, comma separated")).toHaveValue("docker, storage");
    expect(calls.some((call) => call.action === "library.review.accept")).toBe(false);
    expect(calls.some((call) => call.action === "library.review.reject")).toBe(false);
  });

  it("clears the stored questions when every question in the edit panel is blank", async () => {
    const calls = stubApi(
      baseRoutes({
        "library.review.accept": () => accepted(ID_1, "Docker volumes"),
      }),
    );
    renderInbox(ID_1);
    await screen.findByRole("heading", { name: "Docker volumes", level: 2 });
    fireEvent.keyDown(window, { key: "e" });
    const form = await screen.findByRole("form", { name: "Edit draft" });
    fireEvent.change(within(form).getByLabelText("Question 1"), { target: { value: "  " } });
    fireEvent.keyDown(window, { key: "a" });
    await waitFor(() =>
      expect(calls.find((call) => call.action === "library.review.accept")?.body).toEqual({
        id: ID_1,
        title: "Docker volumes",
        body: "Hello **world**",
        tags: ["docker", "storage"],
        questions: [],
        collection_id: null,
      }),
    );
  });

  it("A accepts the edited panel values and moves focus to the next pending draft", async () => {
    let decided = false;
    const items = [
      draft(),
      draft({ id: ID_2, title: "Second draft", snapshot_id: null, questions: [] }),
    ];
    const calls = stubApi(
      baseRoutes({
        "library.review.list": () => ({
          items: decided ? [items[1]] : items,
          total: decided ? 1 : 2,
        }),
        "library.review.accept": () => {
          decided = true;
          return accepted(ID_1, "A better title");
        },
        "library.collections.list": () => ({
          collections: [
            {
              id: "col-1",
              name: "Study",
              description: "",
              created: "2026-12-01T08:00:00Z",
              updated: "2026-12-01T08:00:00Z",
            },
          ],
          unfiled_count: 0,
        }),
      }),
    );
    const opened = vi.fn();
    renderInbox(ID_1, opened);
    await screen.findByRole("heading", { name: "Docker volumes", level: 2 });

    fireEvent.keyDown(window, { key: "e" });
    const form = await screen.findByRole("form", { name: "Edit draft" });
    fireEvent.change(within(form).getByLabelText("Title"), {
      target: { value: "  A better title  " },
    });
    fireEvent.change(within(form).getByLabelText("Body, in Markdown"), {
      target: { value: "New body" },
    });
    fireEvent.change(within(form).getByLabelText("Tags, comma separated"), {
      target: { value: "#docker, study, docker" },
    });
    fireEvent.change(within(form).getByLabelText("Question 1"), {
      target: { value: " What is a volume? " },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Add question" }));
    fireEvent.change(within(form).getByLabelText("Question 2"), {
      target: { value: "How do you remove one?" },
    });
    fireEvent.change(screen.getByLabelText("File into collection"), {
      target: { value: "col-1" },
    });

    fireEvent.keyDown(window, { key: "a" });
    await waitFor(() =>
      expect(calls.find((call) => call.action === "library.review.accept")?.body).toEqual({
        id: ID_1,
        title: "A better title",
        body: "New body",
        tags: ["docker", "study"],
        questions: ["What is a volume?", "How do you remove one?"],
        collection_id: "col-1",
      }),
    );
    expect(calls.some((call) => call.action === "library.review.reject")).toBe(false);
    expect((await screen.findAllByText("Accepted as note-1")).length).toBeGreaterThan(0);
    expect(opened).not.toHaveBeenCalled();

    const list = await screen.findByRole("region", { name: "To review" });
    const nextRow = await within(list).findByRole("button", { name: /Second draft/ });
    await waitFor(() => expect(nextRow).toHaveFocus());
    expect(await screen.findByRole("heading", { name: "Second draft" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Open" }));
    expect(opened).toHaveBeenCalledWith("note-1");
  });

  it("A accepts stored values when the panel is closed, then focuses the heading when none are left", async () => {
    let decided = false;
    const calls = stubApi(
      baseRoutes({
        "library.review.list": () =>
          decided ? { items: [], total: 0 } : { items: [draft()], total: 1 },
        "library.review.accept": () => {
          decided = true;
          return accepted(ID_1, "Docker volumes");
        },
      }),
    );
    renderInbox(ID_1);
    const row = await screen.findByRole("button", { name: /Docker volumes/ });
    row.focus();
    fireEvent.keyDown(row, { key: "a" });
    await waitFor(() =>
      expect(calls.find((call) => call.action === "library.review.accept")?.body).toEqual({
        id: ID_1,
        title: "Docker volumes",
        body: "Hello **world**",
        tags: ["docker", "storage"],
        questions: ["What keeps a named volume after its container is removed?"],
        collection_id: null,
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "To review", level: 1 })).toHaveFocus(),
    );
  });

  it("R rejects the focused draft through library.review.reject and moves to the next draft", async () => {
    let decided = false;
    const items = [draft(), draft({ id: ID_2, title: "Second draft", snapshot_id: null })];
    const calls = stubApi(
      baseRoutes({
        "library.review.list": () => ({
          items: decided ? [items[1]] : items,
          total: decided ? 1 : 2,
        }),
        "library.review.reject": () => {
          decided = true;
          return draft({ status: "rejected", decided_at: "2026-12-02T09:00:00Z" });
        },
      }),
    );
    renderInbox(ID_1);
    const row = await screen.findByRole("button", { name: /Docker volumes/ });
    row.focus();
    fireEvent.keyDown(row, { key: "r" });
    await waitFor(() =>
      expect(calls.find((call) => call.action === "library.review.reject")?.body).toEqual({
        id: ID_1,
      }),
    );
    expect(calls.some((call) => call.action === "library.review.accept")).toBe(false);
    expect((await screen.findAllByText('Rejected "Docker volumes"')).length).toBeGreaterThan(0);
    const nextRow = await screen.findByRole("button", { name: /Second draft/ });
    await waitFor(() => expect(nextRow).toHaveFocus());
  });

  it("ignores R, E and A while typing, with modifiers, and while a dialog is open", async () => {
    const calls = stubApi(baseRoutes());
    renderInbox(ID_1);
    await screen.findByRole("heading", { name: "Docker volumes", level: 2 });

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const editableChild = document.createElement("span");
    editable.append(editableChild);
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(input, textarea, select, editable, dialog);
    try {
      for (const target of [input, textarea, select, editable, editableChild]) {
        for (const key of ["r", "e", "a"]) fireEvent.keyDown(target, { key });
      }
      for (const key of ["r", "e", "a"]) {
        fireEvent.keyDown(window, { key, ctrlKey: true });
        fireEvent.keyDown(window, { key, metaKey: true });
        fireEvent.keyDown(window, { key, altKey: true });
        fireEvent.keyDown(window, { key, shiftKey: true });
        fireEvent.keyDown(window, { key, repeat: true });
        fireEvent.keyDown(window, { key, isComposing: true });
      }
      for (const key of ["r", "e", "a"]) fireEvent.keyDown(window, { key });
      expect(calls.some((call) => call.action === "library.review.accept")).toBe(false);
      expect(calls.some((call) => call.action === "library.review.reject")).toBe(false);
      expect(screen.queryByRole("form", { name: "Edit draft" })).toBeNull();
    } finally {
      for (const node of [input, textarea, select, editable, dialog]) node.remove();
    }

    fireEvent.keyDown(window, { key: "e" });
    const title = await screen.findByLabelText("Title");
    await waitFor(() => expect(title).toHaveFocus());
    for (const key of ["r", "a"]) fireEvent.keyDown(title, { key });
    expect(calls.some((call) => call.action === "library.review.accept")).toBe(false);
    expect(calls.some((call) => call.action === "library.review.reject")).toBe(false);
  });
});

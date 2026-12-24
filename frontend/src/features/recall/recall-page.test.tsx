import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecallItem } from "../../api/actions";
import { noteDetail, problem, stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { previewLabel, promptsOf } from "./recall-logic";
import { RecallPage } from "./recall-page";

afterEach(() => vi.unstubAllGlobals());

const NOTE_1 = "11111111-aaaa-bbbb-cccc-000000000001";
const NOTE_2 = "11111111-aaaa-bbbb-cccc-000000000002";

const PREVIEWS: RecallItem["previews"] = [
  { grade: "forgot", due_on: "2026-12-25", interval_days: 1 },
  { grade: "hard", due_on: "2026-12-25", interval_days: 1 },
  { grade: "good", due_on: "2026-12-30", interval_days: 6 },
  { grade: "easy", due_on: "2027-01-07", interval_days: 14 },
];

function item(over: Partial<RecallItem> = {}): RecallItem {
  return {
    note_id: NOTE_1,
    title: "Docker volumes",
    due_on: "2026-12-24",
    reps: 1,
    snippet: "A named volume is managed by Docker.",
    tainted: false,
    writer: "owner",
    questions: ["What happens to a named volume when its container is removed?"],
    previews: PREVIEWS,
    ...over,
  };
}

function renderRecall() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const route = (path: string, component: () => ReactElement) =>
    createRoute({ getParentRoute: () => root, path, component });
  const router = createRouter({
    routeTree: root.addChildren([route("/", RecallPage), route("/library", () => <p>Library</p>)]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const dueWith = (...items: RecallItem[]) => ({
  today: "2026-12-24",
  total: items.length,
  items,
});

describe("RecallPage", () => {
  it("shows the question first, reveals the note on Space, then grades with previews", async () => {
    const calls = stubApi({
      "library.recall.due": () => dueWith(item(), item({ note_id: NOTE_2, title: "Second" })),
      "library.notes.get": (body) => {
        const note_id = (body as { id: string }).id;
        return noteDetail({ id: note_id, title: "Docker volumes" });
      },
      "library.recall.grade": () => ({
        note_id: NOTE_1,
        due_on: "2026-12-30",
        interval_days: 6,
        reps: 2,
        ease: 2.6,
      }),
    });
    renderRecall();
    expect(await screen.findByRole("heading", { name: "Docker volumes" })).toBeInTheDocument();
    expect(
      screen.getByText("What happens to a named volume when its container is removed?"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Hello **world**")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Good/ })).not.toBeInTheDocument();
    expect(calls.some((call) => call.action === "library.notes.get")).toBe(false);

    // A digit before reveal must not grade.
    fireEvent.keyDown(window, { key: "1" });
    expect(calls.some((call) => call.action === "library.recall.grade")).toBe(false);

    fireEvent.keyDown(window, { key: " " });
    expect(await screen.findByText(/Hello/)).toBeInTheDocument();
    expect(calls.find((call) => call.action === "library.notes.get")?.body).toEqual({
      id: NOTE_1,
    });
    const grades = await screen.findByRole("group", { name: "Grade your recall" });
    expect(within(grades).getByRole("button", { name: /Forgot/ })).toHaveTextContent("tomorrow");
    expect(within(grades).getByRole("button", { name: /Good/ })).toHaveTextContent("in 6 days");
    expect(within(grades).getByRole("button", { name: /Easy/ })).toHaveTextContent("in 14 days");
    const good = within(grades).getByRole("button", { name: /Good/ });
    expect(within(good).getByText("in 6 days")).toHaveAttribute("title", "30 Dec 2026");

    fireEvent.keyDown(window, { key: "3" });
    await waitFor(() =>
      expect(calls.find((call) => call.action === "library.recall.grade")?.body).toEqual({
        note_id: NOTE_1,
        grade: "good",
      }),
    );
    expect(calls.some((call) => call.action.startsWith("library.notes.update"))).toBe(false);
    expect(await screen.findByRole("heading", { name: "Second" })).toBeInTheDocument();
    expect((await screen.findAllByText(/Next review on 30 Dec 2026/)).length).toBeGreaterThan(0);
  });

  it("reveals on the button too and ignores grades before reveal, while typing and with modifiers", async () => {
    const calls = stubApi({
      "library.recall.due": () => dueWith(item({ questions: ["Only question?"] })),
      "library.notes.get": () => noteDetail({ id: NOTE_1, title: "Docker volumes" }),
      "library.recall.grade": () => ({
        note_id: NOTE_1,
        due_on: "2027-01-07",
        interval_days: 14,
        reps: 2,
        ease: 2.7,
      }),
    });
    renderRecall();
    const reveal = await screen.findByRole("button", { name: /Show the note/ });
    const input = document.createElement("input");
    document.body.append(input);
    try {
      fireEvent.keyDown(input, { key: " " });
      fireEvent.keyDown(input, { key: "1" });
      expect(screen.getByText("Only question?")).toBeInTheDocument();
      expect(screen.queryByText(/Hello/)).not.toBeInTheDocument();

      fireEvent.click(reveal);
      expect(await screen.findByText(/Hello/)).toBeInTheDocument();
      for (const key of ["1", "2", "3", "4"]) {
        fireEvent.keyDown(input, { key });
      }
      const editable = document.createElement("div");
      editable.setAttribute("contenteditable", "true");
      document.body.append(editable);
      fireEvent.keyDown(editable, { key: "1" });
      editable.remove();
      fireEvent.keyDown(window, { key: "1", ctrlKey: true });
      fireEvent.keyDown(window, { key: "2", metaKey: true });
      fireEvent.keyDown(window, { key: "3", altKey: true });
      fireEvent.keyDown(window, { key: "4", shiftKey: true });
      expect(calls.some((call) => call.action === "library.recall.grade")).toBe(false);

      fireEvent.keyDown(window, { key: "4" });
      await waitFor(() =>
        expect(calls.find((call) => call.action === "library.recall.grade")?.body).toEqual({
          note_id: NOTE_1,
          grade: "easy",
        }),
      );
    } finally {
      input.remove();
    }
  });

  it("ignores shortcuts while a dialog is open even when focus is outside it", async () => {
    const calls = stubApi({
      "library.recall.due": () => dueWith(item({ questions: ["Only question?"] })),
      "library.notes.get": () => noteDetail({ id: NOTE_1, title: "Docker volumes" }),
      "library.recall.grade": () => ({
        note_id: NOTE_1,
        due_on: "2026-12-30",
        interval_days: 6,
        reps: 2,
        ease: 2.6,
      }),
    });
    renderRecall();
    await screen.findByRole("button", { name: /Show the note/ });
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    try {
      fireEvent.keyDown(window, { key: " " });
      fireEvent.keyDown(document.body, { key: " " });
      expect(screen.queryByText(/Hello/)).not.toBeInTheDocument();
      expect(calls.some((call) => call.action === "library.notes.get")).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: /Show the note/ }));
      expect(await screen.findByText(/Hello/)).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "1" });
      fireEvent.keyDown(document.body, { key: "3" });
      fireEvent.keyDown(document.body, { key: "4" });
      expect(calls.some((call) => call.action === "library.recall.grade")).toBe(false);
    } finally {
      dialog.remove();
    }
  });

  it("prompts with the title when a note has no questions", async () => {
    stubApi({
      "library.recall.due": () => dueWith(item({ title: "Fallback title", questions: [] })),
      "library.notes.get": () => noteDetail({ id: NOTE_1, title: "Fallback title" }),
    });
    renderRecall();
    expect(await screen.findByRole("heading", { name: "Fallback title" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Good/ })).not.toBeInTheDocument();
    expect(promptsOf([], "Fallback title")).toEqual(["Fallback title"]);
    expect(previewLabel({ interval_days: 2 })).toBe("in 2 days");
  });

  it("says when nothing is due and links to the Library", async () => {
    stubApi({ "library.recall.due": () => dueWith() });
    renderRecall();
    expect(await screen.findByText("No notes are due for recall.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Library" })).toHaveAttribute("href", "/library");
  });

  it("reports a load failure and retries", async () => {
    let fail = true;
    stubApi({
      "library.recall.due": () =>
        fail ? problem(500, "internal", "database is locked") : dueWith(),
    });
    renderRecall();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the notes due for recall.");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No notes are due for recall.")).toBeInTheDocument();
  });
});

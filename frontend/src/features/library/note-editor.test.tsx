import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyCollections, noteDetail, problem, stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { NoteEditor } from "./note-editor";

afterEach(() => vi.unstubAllGlobals());

const note = noteDetail();

/** The editor on "/", plus a link that leaves it for "/other". */
function renderEditor(handlers: { onSavedAsNew?: (id: string) => void } = {}) {
  const root = createRootRoute({ component: Outlet });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <>
        <NoteEditor
          note={note}
          onSaved={vi.fn()}
          onSavedAsNew={handlers.onSavedAsNew ?? vi.fn()}
          onCancel={vi.fn()}
          onReload={async () => undefined}
        />
        <Link to={"/other" as "/"}>leave the editor</Link>
      </>
    ),
  });
  const other = createRoute({
    getParentRoute: () => root,
    path: "/other",
    component: () => <p>the other page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, other]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("NoteEditor unsaved changes", () => {
  it("leaves at once when nothing was changed", async () => {
    stubApi({ "library.collections.list": () => emptyCollections });
    renderEditor();
    fireEvent.click(await screen.findByText("leave the editor"));
    expect(await screen.findByText("the other page")).toBeInTheDocument();
  });

  it("asks before discarding edits, and Keep editing stays put", async () => {
    stubApi({ "library.collections.list": () => emptyCollections });
    renderEditor();
    fireEvent.change(await screen.findByLabelText("Note, in Markdown"), {
      target: { value: "unsaved words" },
    });
    fireEvent.click(screen.getByText("leave the editor"));

    const dialog = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText("Note, in Markdown")).toHaveValue("unsaved words");
    expect(screen.queryByText("the other page")).toBeNull();

    fireEvent.click(screen.getByText("leave the editor"));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard changes",
      }),
    );
    expect(await screen.findByText("the other page")).toBeInTheDocument();
  });

  it("prompts before the browser tab closes only while there are unsaved edits", async () => {
    stubApi({ "library.collections.list": () => emptyCollections });
    renderEditor();
    const title = await screen.findByLabelText("Title");
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    fireEvent.change(title, { target: { value: "Changed" } });
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});

describe("NoteEditor conflict", () => {
  it("can keep the owner's text as a new note", async () => {
    const calls = stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.update": () => problem(409, "conflict", "changed"),
      "library.notes.create": () => noteDetail({ id: "new-note-id" }),
    });
    const onSavedAsNew = vi.fn();
    renderEditor({ onSavedAsNew });
    fireEvent.change(await screen.findByLabelText("Note, in Markdown"), {
      target: { value: "my careful rewrite" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save as a new note" }));
    await waitFor(() => expect(onSavedAsNew).toHaveBeenCalledWith("new-note-id"));
    expect(calls.find((c) => c.action === "library.notes.create")?.body).toMatchObject({
      title: "Plain note (my version)",
      body: "my careful rewrite",
    });
  });

  it("copies the owner's text to the clipboard", async () => {
    stubApi({
      "library.collections.list": () => emptyCollections,
      "library.notes.update": () => problem(409, "conflict", "changed"),
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderEditor();
    fireEvent.change(await screen.findByLabelText("Note, in Markdown"), {
      target: { value: "keep this" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy my text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Plain note\n\nkeep this"));
  });
});

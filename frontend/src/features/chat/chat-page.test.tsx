import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChatFile, uploadChatFile } from "../../api/actions";
import { ApiError } from "../../api/client";
import { stubApi } from "../../test/api-stub";
import { ToastProvider } from "../../ui/toast";
import { UploadsProvider } from "./attachments";
import { ChatPage, validateChatSearch } from "./chat-page";
import { QueueProvider } from "./queue-store";

vi.mock("../../api/actions", async (original) => ({
  ...(await original<typeof import("../../api/actions")>()),
  uploadChatFile: vi.fn(),
}));
const upload = vi.mocked(uploadChatFile);

beforeEach(() => {
  upload.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const thread = (id: string) => ({
  id,
  title: `Chat ${id}`,
  agent_id: "librarian",
  tainted: false,
  created: "2026-12-02T08:00:00Z",
  updated: "2026-12-02T08:00:00Z",
  deleted_at: null,
});

/** The page under a root that holds what the app shell holds: toasts and the uploads. */
async function setup(at: string) {
  const calls = stubApi({
    "chat.threads.list": () => ({ threads: [thread("a"), thread("b")], trashed: [] }),
    "chat.threads.get": (body) => {
      const { id } = body as { id: string };
      return id === "gone"
        ? Response.json({ code: "not_found", detail: "no chat", status: 404 }, { status: 404 })
        : { thread: thread(id), messages: [], questions: [] };
    },
    "chat.threads.create": () => thread("new"),
    "chat.files.list": () => ({ files: [] }),
    "agents.list": () => ({ agents: [], trashed: [], grantable: [] }),
    "skills.list": () => ({ skills: [], trashed: [], grantable: [] }),
  });
  const root = createRootRoute({
    component: () => (
      <ToastProvider>
        <UploadsProvider>
          <QueueProvider>
            <Outlet />
          </QueueProvider>
        </UploadsProvider>
      </ToastProvider>
    ),
  });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/chat",
    validateSearch: validateChatSearch,
    component: ChatPage,
  });
  const other = createRoute({
    getParentRoute: () => root,
    path: "/other",
    component: () => <p>Elsewhere</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat, other]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const page = () => {
    const root = view.container.querySelector(".chat");
    if (!root) throw new Error("no chat page");
    return root;
  };
  const drop = (name: string) =>
    fireEvent.drop(page(), {
      dataTransfer: { types: ["Files"], files: [new File(["x"], name)] },
    });
  const openChat = (id: string) =>
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Chat ${id}`) }));
  return { calls, router, drop, openChat };
}

/** An upload the test finishes itself. */
function held() {
  const end = { fail: (_: Error) => {} };
  upload.mockImplementation(
    () =>
      new Promise<ChatFile>((_, reject) => {
        end.fail = reject;
      }),
  );
  return end;
}

const heading = (name: string) => screen.findByRole("heading", { name });
const tray = () => screen.queryByRole("list", { name: "Files being attached" });

describe("files and the chat page", () => {
  it("keeps an upload with its own chat while another is open", async () => {
    const end = held();
    const { drop, openChat } = await setup("/chat?thread=a");
    await heading("Chat a");
    drop("mine.txt");
    expect(tray()).toHaveTextContent("mine.txt");

    openChat("b");
    await heading("Chat b");
    expect(tray()).toBeNull();
    end.fail(new ApiError("invalid_input", "the file is empty", 422));

    openChat("a");
    await heading("Chat a");
    await waitFor(() => expect(tray()).toHaveTextContent("The file is empty"));
    expect(upload.mock.calls.map((call) => call[0])).toEqual(["a"]);
  });

  it("keeps the row and its error after leaving Chat and coming back", async () => {
    const end = held();
    const { drop, router } = await setup("/chat?thread=a");
    await heading("Chat a");
    drop("mine.txt");
    router.history.push("/other");
    await screen.findByText("Elsewhere");
    end.fail(new ApiError("invalid_input", "the file is empty", 422));
    router.history.push("/chat?thread=a");
    await heading("Chat a");
    await waitFor(() => expect(tray()).toHaveTextContent("The file is empty"));
  });

  it("starts one chat for two quick drops when none is open", async () => {
    held();
    const { calls, drop } = await setup("/chat");
    await screen.findByText("No chat open.");
    drop("one.txt");
    drop("two.txt");
    await heading("Chat new");
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(upload.mock.calls.map((call) => call[0])).toEqual(["new", "new"]);
    expect(calls.filter((c) => c.action === "chat.threads.create")).toHaveLength(1);
  });

  it("says so when a file is dropped on a chat that could not be opened", async () => {
    const { drop } = await setup("/chat?thread=gone");
    await screen.findByRole("alert");
    drop("lost.txt");
    expect(
      await screen.findAllByText("This chat could not be opened, so nothing was attached."),
    ).not.toHaveLength(0);
    expect(upload).not.toHaveBeenCalled();
  });
});

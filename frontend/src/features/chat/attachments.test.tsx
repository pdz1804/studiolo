import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uploadChatFile } from "../../api/actions";
import { ApiError } from "../../api/client";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import {
  AttachmentsContext,
  AttachmentsSection,
  MAX_FILE_BYTES,
  UploadStatus,
  UploadsProvider,
  useUploads,
} from "./attachments";
import { Composer } from "./composer";

vi.mock("../../api/actions", async (original) => ({
  ...(await original<typeof import("../../api/actions")>()),
  uploadChatFile: vi.fn(),
}));
const upload = vi.mocked(uploadChatFile);

// Braces matter: a function returned from a hook is run as its cleanup.
beforeEach(() => {
  upload.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const saved = {
  id: "f-1",
  thread_id: "t-1",
  name: "outline.pdf",
  media_type: "application/pdf",
  size_bytes: 2048,
  pages: null,
  message_id: null,
  created: "2026-12-02T08:00:00Z",
};

function Harness({ onSend }: { onSend: (text: string, skill?: string) => boolean | undefined }) {
  const { uploads, add, dismiss, remove, sent } = useUploads();
  return (
    <AttachmentsContext.Provider
      value={{
        threadId: "t-1",
        uploads,
        add: (files) => add("t-1", files),
        dismiss,
        remove: (id, name) => remove("t-1", id, name),
        sent: () => sent("t-1"),
      }}
    >
      <Composer
        agents={[]}
        skills={[]}
        agentId="librarian"
        onAgentChange={() => undefined}
        onSend={onSend}
        onStop={() => undefined}
        busy={false}
      />
      <AttachmentsSection />
      <UploadStatus />
    </AttachmentsContext.Provider>
  );
}

async function setup() {
  let files: (typeof saved)[] = [];
  const calls = stubApi({
    "chat.files.list": () => ({ files }),
    "chat.files.remove": () => {
      files = [];
      return saved;
    },
  });
  const onSend = vi.fn(() => true);
  const view = renderWithProviders(
    <UploadsProvider>
      <Harness onSend={onSend} />
    </UploadsProvider>,
  );
  const box = await screen.findByRole("combobox", { name: "Message" });
  const input = view.container.querySelector<HTMLInputElement>('form input[type="file"]');
  if (!input) throw new Error("no file input");
  const pick = (file: File) => fireEvent.change(input, { target: { files: [file] } });
  const store = () => {
    files = [saved];
  };
  return { calls, onSend, box, pick, store };
}

const pdf = () => new File(["%PDF-1.4"], "outline.pdf", { type: "application/pdf" });
const tray = () => screen.getByRole("list", { name: "Files being attached" });

describe("attaching files", () => {
  it("shows progress, then lists the file with a download link, and removes it", async () => {
    let finish = () => {};
    const { calls, pick, store } = await setup();
    upload.mockImplementation(
      (_thread, _file, onProgress) =>
        new Promise((resolve) => {
          onProgress?.(40);
          finish = () => {
            store();
            resolve(saved);
          };
        }),
    );
    pick(pdf());
    expect(await screen.findByText("Adding, 40% sent")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove outline.pdf" })).toBeNull();
    finish();
    const link = await screen.findByRole("link", { name: "outline.pdf" });
    expect(link).toHaveAttribute("href", "/api/chat/t-1/files/f-1");
    expect(link).toHaveAttribute("download", "outline.pdf");
    expect(within(tray()).getByText("Added")).toBeInTheDocument();

    fireEvent.click(within(tray()).getByRole("button", { name: "Remove outline.pdf" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "outline.pdf" })).toBeNull());
    expect(screen.queryByRole("list", { name: "Files being attached" })).toBeNull();
    expect(calls.find((c) => c.action === "chat.files.remove")?.body).toEqual({
      thread_id: "t-1",
      id: "f-1",
    });
  });

  it("refuses a file over the limit without sending it, and takes one exactly at it", async () => {
    const { pick } = await setup();
    upload.mockResolvedValue(saved);
    const big = pdf();
    Object.defineProperty(big, "size", { value: MAX_FILE_BYTES + 1 });
    pick(big);
    expect(await screen.findByText("The file is larger than 20 MB")).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
    const exact = pdf();
    Object.defineProperty(exact, "size", { value: 20_971_520 });
    pick(exact);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("says why the server did not add a file, and lets the row be dismissed", async () => {
    const { calls, pick } = await setup();
    upload.mockRejectedValue(new ApiError("invalid_input", "the file is empty", 422));
    pick(pdf());
    expect(await screen.findByText("The file is empty")).toBeInTheDocument();
    expect(screen.getByText("Not added")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove outline.pdf" }));
    expect(screen.queryByText("Not added")).toBeNull();
    expect(calls.some((c) => c.action === "chat.files.remove")).toBe(false);
  });

  it("attaches a pasted file but leaves a paste that carries text alone", async () => {
    const { box } = await setup();
    upload.mockResolvedValue(saved);
    fireEvent.paste(box, {
      clipboardData: { files: [pdf()], types: ["text/plain", "Files"] },
    });
    expect(upload).not.toHaveBeenCalled();
    fireEvent.paste(box, { clipboardData: { files: [pdf()], types: ["Files"] } });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("clears finished rows when a message is sent", async () => {
    const { box, pick, onSend } = await setup();
    upload.mockResolvedValue(saved);
    pick(pdf());
    await screen.findByText("Added");
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "Files being attached" })).toBeNull();
  });

  it("announces each outcome in a status line that is there from the start", async () => {
    const { pick, store } = await setup();
    const spoken = () => screen.getAllByRole("status").map((line) => line.textContent);
    expect(spoken()).toContain("");
    upload.mockRejectedValueOnce(new ApiError("invalid_input", "the file is empty", 422));
    pick(pdf());
    await waitFor(() => expect(spoken()).toContain("outline.pdf not added. The file is empty"));
    const big = new File(["x"], "huge.pdf");
    Object.defineProperty(big, "size", { value: MAX_FILE_BYTES + 1 });
    pick(big);
    await waitFor(() =>
      expect(spoken()).toContain("huge.pdf not added. The file is larger than 20 MB"),
    );
    upload.mockImplementation(async () => {
      store();
      return saved;
    });
    pick(pdf());
    await waitFor(() => expect(spoken()).toContain("outline.pdf added."));
    fireEvent.click(await screen.findByRole("button", { name: "Remove huge.pdf" }));
    await waitFor(() => expect(spoken()).toContain("huge.pdf removed."));
  });

  it("keeps the keyboard in the list after Remove, then on the Attach button", async () => {
    const { pick } = await setup();
    upload.mockRejectedValue(new ApiError("invalid_input", "the file is empty", 422));
    pick(new File(["x"], "a.txt"));
    pick(new File(["x"], "b.txt"));
    await waitFor(() => expect(screen.getAllByText("Not added")).toHaveLength(2));
    const press = (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
    };
    press("Remove a.txt");
    expect(screen.getByRole("button", { name: "Remove b.txt" })).toHaveFocus();
    press("Remove b.txt");
    expect(screen.getByRole("button", { name: "Attach" })).toHaveFocus();
  });

  it("moves to Add a file when the workspace list empties", async () => {
    const { pick, store } = await setup();
    upload.mockImplementation(async () => {
      store();
      return saved;
    });
    pick(pdf());
    const panel = (await screen.findByRole("link", { name: "outline.pdf" })).closest("section");
    if (!panel) throw new Error("no panel");
    fireEvent.click(within(panel).getByRole("button", { name: "Remove outline.pdf" }));
    expect(within(panel).getByRole("button", { name: "Add a file" })).toHaveFocus();
  });
});

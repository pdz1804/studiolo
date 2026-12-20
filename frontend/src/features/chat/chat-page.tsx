import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { useAgents } from "../agents/queries";
import {
  AttachmentsContext,
  FILE_KINDS,
  FilePicker,
  UploadStatus,
  useUploads,
} from "./attachments";
import "./chat.css";
import { DEFAULT_AGENT, EMPTY_QUEUE, type QueueState } from "./chat-logic";
import { Conversation } from "./conversation";
import { refreshThreads, useThread } from "./queries";
import { ThreadRail } from "./thread-rail";
import { defaultWorkspaceOpen, saveWorkspaceOpen, Workspace } from "./workspace";

export type ChatSearch = { thread?: string; starter?: string };

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

export function validateChatSearch(raw: Record<string, unknown>): ChatSearch {
  return { thread: text(raw.thread), starter: text(raw.starter) };
}

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** Chat: threads on the left, the open conversation on the right. */
export function ChatPage() {
  const search = useSearch({ from: "/chat" });
  const navigate = useNavigate({ from: "/chat" });
  const agents = useAgents();
  const thread = useThread(search.thread);
  const [workspaceOpen, setWorkspaceOpen] = useState(defaultWorkspaceOpen);
  // Each chat's waiting queue lives in this window; leaving a chat pauses its queue.
  const [queues, setQueues] = useState<Record<string, QueueState>>({});
  const updateQueue = useCallback((id: string, update: (previous: QueueState) => QueueState) => {
    setQueues((all) => {
      const current = all[id] ?? EMPTY_QUEUE;
      const next = update(current);
      return next === current ? all : { ...all, [id]: next };
    });
  }, []);
  const previousThread = useRef<string | undefined>(search.thread);
  useEffect(() => {
    const previous = previousThread.current;
    if (previous && previous !== search.thread) {
      setQueues((all) => {
        const queue = all[previous];
        if (!queue || queue.items.length === 0) return all;
        return { ...all, [previous]: { ...queue, pause: "switched" } };
      });
    }
    previousThread.current = search.thread;
  }, [search.thread]);
  const queuedCount = Object.values(queues).reduce((total, queue) => total + queue.items.length, 0);
  // The desktop shell reads this count before its window closes, since a native close skips the
  // page's own beforeunload warning.
  useEffect(() => {
    const page = window as Window & { __studioloQueuedMessages?: number };
    page.__studioloQueuedMessages = queuedCount;
    return () => {
      page.__studioloQueuedMessages = 0;
    };
  }, [queuedCount]);
  useEffect(() => {
    if (queuedCount === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queuedCount]);
  const [selectedResult, setSelectedResult] = useState<{
    threadId: string;
    runId: string;
    resultStep?: number;
    hasFull?: boolean;
  } | null>(null);

  const closeWorkspace = useCallback(() => {
    setWorkspaceOpen(false);
    saveWorkspaceOpen(false);
    setSelectedResult(null);
  }, []);
  const openWorkspace = useCallback(() => {
    setWorkspaceOpen(true);
    saveWorkspaceOpen(true);
  }, []);
  const openFullResult = useCallback(
    (runId: string, step: number) => {
      if (!search.thread) return;
      setSelectedResult({ threadId: search.thread, runId, resultStep: step, hasFull: true });
      setWorkspaceOpen(true);
    },
    [search.thread],
  );
  const selectResult = useCallback(
    (selection: { runId: string; resultStep?: number; hasFull?: boolean } | null) => {
      setSelectedResult(
        selection && search.thread ? { ...selection, threadId: search.thread } : null,
      );
    },
    [search.thread],
  );

  const select = useCallback(
    (id: string | undefined) => void navigate({ search: { thread: id } }),
    [navigate],
  );
  const clearStarter = useCallback(
    () => void navigate({ search: (prev) => ({ ...prev, starter: undefined }), replace: true }),
    [navigate],
  );

  const client = useQueryClient();
  const toast = useToast();
  const { uploads, add, dismiss, remove, sent } = useUploads();
  const openId = thread.data?.thread.id;

  // Files given before any chat is open start one; files that follow quickly join it.
  const starting = useRef<Promise<string> | null>(null);
  async function startChatWith(files: File[]) {
    starting.current ??= api.createThread(DEFAULT_AGENT).then(async (created) => {
      await refreshThreads(client);
      select(created.id);
      return created.id;
    });
    try {
      add(await starting.current, files);
    } catch (e) {
      toast(toApiError(e).message);
    } finally {
      starting.current = null;
    }
  }

  // Entering and leaving fire for every child the pointer crosses, so they are counted.
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const canDrop = Boolean(openId) || !search.thread;

  function onDrag(event: DragEvent, step: 1 | -1) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth.current = Math.max(0, depth.current + step);
    setDragging(depth.current > 0);
  }

  function onDrop(event: DragEvent) {
    if (!hasFiles(event)) return;
    // Always: otherwise the browser leaves the app to show the file.
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    if (openId) add(openId, files);
    else if (!search.thread) void startChatWith(files);
    else if (thread.isError) toast("This chat could not be opened, so nothing was attached.");
    else toast("This chat is still loading. Attach the file again in a moment.");
  }

  const attachments = openId
    ? {
        threadId: openId,
        uploads: uploads.filter((u) => u.threadId === openId),
        add: (files: File[]) => add(openId, files),
        dismiss,
        remove: (fileId: string, name: string) => remove(openId, fileId, name),
        sent: () => sent(openId),
      }
    : null;

  return (
    <AttachmentsContext.Provider value={attachments}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is a shortcut; the Attach buttons do the same from the keyboard */}
      <div
        className={workspaceOpen && thread.data ? "chat workspace-visible" : "chat"}
        onDragEnter={(event) => onDrag(event, 1)}
        onDragLeave={(event) => onDrag(event, -1)}
        onDragOver={(event) => {
          if (hasFiles(event)) event.preventDefault();
        }}
        onDrop={onDrop}
      >
        <UploadStatus />
        <ThreadRail selected={search.thread} onSelect={select} newChatAgent={DEFAULT_AGENT} />
        <section className="convo" aria-label="Conversation">
          {dragging && canDrop && (
            <div className="drop-zone">
              <b>Drop files to attach them to this chat</b>
              <span>{FILE_KINDS}</span>
            </div>
          )}
          {!search.thread && (
            <div className="empty">
              <b>No chat open.</b>
              <p>Pick a chat on the left, or press New chat. A file you attach starts a new one.</p>
              <FilePicker label="Attach a file" onFiles={(files) => void startChatWith(files)} />
            </div>
          )}
          {search.thread && thread.isPending && <p className="muted">Loading the chat</p>}
          {search.thread && thread.isError && (
            <p className="err" role="alert">
              {toApiError(thread.error).message}
            </p>
          )}
          {thread.data && (
            <>
              <div className="convo-h">
                <h1 className="view-title">{thread.data.thread.title}</h1>
                {thread.data.thread.tainted && (
                  <span className="tag web">Web content seen: writes always ask you</span>
                )}
                {!workspaceOpen && (
                  <button type="button" className="btn sm workspace-reopen" onClick={openWorkspace}>
                    Open workspace
                  </button>
                )}
              </div>
              <Conversation
                key={thread.data.thread.id}
                detail={thread.data}
                agents={agents.data?.agents ?? []}
                starter={search.starter}
                onStarterUsed={clearStarter}
                onOpenFullResult={openFullResult}
                queue={queues[thread.data.thread.id] ?? EMPTY_QUEUE}
                onQueueChange={(update) => updateQueue(thread.data.thread.id, update)}
              />
            </>
          )}
        </section>
        {thread.data && (
          <Workspace
            detail={thread.data}
            open={workspaceOpen}
            onClose={closeWorkspace}
            selected={selectedResult?.threadId === search.thread ? selectedResult : null}
            onSelectResult={selectResult}
          />
        )}
      </div>
    </AttachmentsContext.Provider>
  );
}

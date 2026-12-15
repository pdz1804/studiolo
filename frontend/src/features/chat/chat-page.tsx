import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toApiError } from "../../api/client";
import { useAgents } from "../agents/queries";
import "./chat.css";
import { DEFAULT_AGENT } from "./chat-logic";
import { Conversation } from "./conversation";
import { useThread } from "./queries";
import { ThreadRail } from "./thread-rail";
import { defaultWorkspaceOpen, saveWorkspaceOpen, Workspace } from "./workspace";

export type ChatSearch = { thread?: string; starter?: string };

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

export function validateChatSearch(raw: Record<string, unknown>): ChatSearch {
  return { thread: text(raw.thread), starter: text(raw.starter) };
}

/** Chat: threads on the left, the open conversation on the right. */
export function ChatPage() {
  const search = useSearch({ from: "/chat" });
  const navigate = useNavigate({ from: "/chat" });
  const agents = useAgents();
  const thread = useThread(search.thread);
  const [workspaceOpen, setWorkspaceOpen] = useState(defaultWorkspaceOpen);
  const [selectedResult, setSelectedResult] = useState<{
    threadId: string;
    runId: string;
    resultStep?: number;
    hasFull?: boolean;
  } | null>(null);

  useEffect(() => saveWorkspaceOpen(workspaceOpen), [workspaceOpen]);

  const closeWorkspace = useCallback(() => {
    setWorkspaceOpen(false);
    setSelectedResult(null);
  }, []);
  const openWorkspace = useCallback(() => setWorkspaceOpen(true), []);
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

  return (
    <div className={workspaceOpen && thread.data ? "chat workspace-visible" : "chat"}>
      <ThreadRail selected={search.thread} onSelect={select} newChatAgent={DEFAULT_AGENT} />
      <section className="convo" aria-label="Conversation">
        {!search.thread && (
          <div className="empty">
            <b>No chat open.</b>
            <p>Pick a chat on the left, or press New chat.</p>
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
            />
            <Workspace
              detail={thread.data}
              open={workspaceOpen}
              onClose={closeWorkspace}
              selected={selectedResult?.threadId === search.thread ? selectedResult : null}
              onSelectResult={selectResult}
            />
          </>
        )}
      </section>
    </div>
  );
}

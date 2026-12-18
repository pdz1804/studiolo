import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { api, type ChatMessage, type RunDetail, type ThreadDetail } from "../../api/actions";
import { agentKeys } from "../agents/queries";
import { AttachmentsSection } from "./attachments";
import { RememberedSection } from "./remembered-section";
import { prettyJson, shortResult, stepsFromRun, type ToolStep } from "./steps";
import { toolId, toolLabel } from "./tool-labels";

const WORKSPACE_KEY = "studiolo.chat.workspace.open";

type ResultSelection = { runId: string; resultStep?: number; hasFull?: boolean };

type Props = {
  detail: ThreadDetail;
  open: boolean;
  onClose: () => void;
  selected: ResultSelection | null;
  onSelectResult: (selection: ResultSelection | null) => void;
};

type ActivityItem = { message: ChatMessage; step: ToolStep };

function activityFor(messages: ChatMessage[], runs: Map<string, RunDetail>): ActivityItem[] {
  return messages.flatMap((message) => {
    if (message.role !== "assistant" || !message.run_id) return [];
    const run = runs.get(message.run_id);
    if (!run) return [];
    return stepsFromRun(run)
      .filter((step): step is ToolStep => step.kind === "tool")
      .map((step) => ({ message, step }));
  });
}

function uniqueSources(messages: ChatMessage[]) {
  const seen = new Set<string>();
  return messages.flatMap((message) =>
    message.role !== "assistant"
      ? []
      : message.sources.filter((source) => {
          if (seen.has(source.note_id)) return false;
          seen.add(source.note_id);
          return true;
        }),
  );
}

function humanResult(output: string): string {
  const result = shortResult(output);
  return result.text || "No result";
}

export function Workspace({ detail, open, onClose, selected, onSelectResult }: Props) {
  const assistantMessages = detail.messages.filter(
    (message) => message.role === "assistant" && message.run_id,
  );
  const runQueries = useQueries({
    queries: assistantMessages.map((message) => ({
      queryKey: agentKeys.run(message.run_id ?? ""),
      queryFn: () => api.run(message.run_id ?? ""),
      enabled: Boolean(message.run_id),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const runs = useMemo(() => {
    const result = new Map<string, RunDetail>();
    assistantMessages.forEach((message, index) => {
      const run = runQueries[index]?.data;
      if (message.run_id && run) result.set(message.run_id, run);
    });
    return result;
  }, [assistantMessages, runQueries]);
  const activity = useMemo(() => activityFor(detail.messages, runs), [detail.messages, runs]);
  const sources = useMemo(() => uniqueSources(detail.messages), [detail.messages]);

  const fullQuery = useQuery({
    queryKey: agentKeys.run(selected?.runId ?? "", selected?.resultStep),
    queryFn: () => api.run(selected?.runId ?? "", selected?.resultStep),
    enabled: Boolean(selected?.hasFull && selected.resultStep),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const fullStep = fullQuery.data?.step_log.find((step) => step.n === selected?.resultStep);
  const selectedTool = selected
    ? activity.find(
        ({ step }) => step.runId === selected.runId && step.resultStep === selected.resultStep,
      )?.step
    : undefined;
  const input = selectedTool?.input ?? "";
  const output = selected?.hasFull
    ? (fullStep?.full_detail ?? selectedTool?.output ?? "")
    : (selectedTool?.output ?? "");
  const [copiedKey, setCopiedKey] = useState("");
  const selectionKey = selected ? `${selected.runId}:${selected.resultStep ?? "call"}` : "";
  const copied = selectionKey !== "" && copiedKey === selectionKey;

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (selected) onSelectResult(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose, onSelectResult, selected]);

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(output);
      setCopiedKey(selectionKey);
    } catch {
      setCopiedKey("");
    }
  }

  if (!open) return null;

  return (
    <aside className="workspace" aria-label="Workspace">
      {selected ? (
        <div className="workspace-result">
          <header className="workspace-heading">
            <button
              type="button"
              className="btn sm workspace-back"
              onClick={() => onSelectResult(null)}
            >
              ← Workspace
            </button>
            <button
              type="button"
              className="btn sm workspace-close"
              aria-label="Close the workspace"
              onClick={onClose}
            >
              ×
            </button>
          </header>
          <h2>{selectedTool ? toolLabel(selectedTool.tool, false) : "Tool result"}</h2>
          <p className="workspace-tool-id">{selectedTool ? toolId(selectedTool.tool) : ""}</p>
          <h3>What it was asked</h3>
          <pre className="workspace-data">{prettyJson(input) || "nothing"}</pre>
          <div className="workspace-result-heading">
            <h3>What came back</h3>
            {selected.hasFull && <span className="workspace-full-tag">Full result</span>}
          </div>
          {selected.hasFull && fullQuery.isPending && (
            <p className="muted workspace-muted" role="status">
              Loading the full result…
            </p>
          )}
          {selected.hasFull && fullQuery.isError && (
            <p className="err workspace-muted" role="alert">
              Could not load the full result. The preview is shown below.
            </p>
          )}
          {selected.hasFull &&
            !fullQuery.isPending &&
            !fullQuery.isError &&
            !fullStep?.full_detail && (
              <p className="muted workspace-muted">
                A full result was not saved for this action. Showing the available preview.
              </p>
            )}
          {!selected.hasFull && selectedTool && (
            <p className="muted workspace-muted">
              A full result was not saved for this action. Showing the available preview.
            </p>
          )}
          <pre className="workspace-data workspace-output">{prettyJson(output) || "nothing"}</pre>
          {output && (
            <div className="workspace-copy-row">
              <button type="button" className="btn sm" onClick={() => void copyResult()}>
                {copied ? "Copied" : "Copy result"}
              </button>
              {!copied && output === "" && <span className="muted sm">No result to copy.</span>}
            </div>
          )}
        </div>
      ) : (
        <>
          <header className="workspace-heading">
            <h2>Workspace</h2>
            <button
              type="button"
              className="btn sm workspace-close"
              aria-label="Close the workspace"
              onClick={onClose}
            >
              ×
            </button>
          </header>
          <section className="workspace-section" aria-labelledby="workspace-questions">
            <div className="workspace-section-heading">
              <h3 id="workspace-questions">Questions</h3>
              <span>{detail.messages.filter((message) => message.role === "user").length}</span>
            </div>
            {detail.messages.some((message) => message.role === "user") ? (
              <ul className="workspace-list workspace-questions">
                {detail.messages
                  .filter((message) => message.role === "user")
                  .map((message) => (
                    <li key={message.id}>
                      <a href={`#chat-message-${message.id}`} title={message.text}>
                        {message.text}
                      </a>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="workspace-empty">Questions you ask will appear here.</p>
            )}
          </section>
          <section className="workspace-section" aria-labelledby="workspace-activity">
            <div className="workspace-section-heading">
              <h3 id="workspace-activity">Activity</h3>
              <span>{activity.length}</span>
            </div>
            {activity.length ? (
              <ul className="workspace-list workspace-activity">
                {activity.map(({ message, step }) => {
                  const result =
                    step.state === "running" ? "Still running" : humanResult(step.output);
                  return (
                    <li key={`${message.id}-${step.id}`}>
                      <button
                        type="button"
                        className="workspace-activity-button"
                        data-state={step.state}
                        onClick={() =>
                          onSelectResult({
                            runId: step.runId ?? message.run_id ?? "",
                            resultStep: step.resultStep,
                            hasFull: step.hasFull,
                          })
                        }
                      >
                        <span className="workspace-activity-mark" aria-hidden="true">
                          {step.state === "error" ? "×" : "✓"}
                        </span>
                        <span className="workspace-activity-copy">
                          <strong>{toolLabel(step.tool, false)}</strong>
                          <small>{result}</small>
                          <code>{toolId(step.tool)}</code>
                        </span>
                        {step.hasFull && <span className="workspace-activity-full">Full</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : runQueries.some((query) => query.isPending) ? (
              <p className="workspace-empty">Loading chat activity…</p>
            ) : (
              <p className="workspace-empty">Tool actions from this chat will appear here.</p>
            )}
          </section>
          <AttachmentsSection />
          <RememberedSection threadId={detail.thread.id} />
          <section className="workspace-section workspace-notes" aria-labelledby="workspace-notes">
            <div className="workspace-section-heading">
              <h3 id="workspace-notes">Notes used</h3>
              <span>{sources.length}</span>
            </div>
            {sources.length ? (
              <ul className="workspace-list">
                {sources.map((source) => (
                  <li key={source.note_id}>
                    <Link to="/library" search={{ note: source.note_id }}>
                      <span className="workspace-note-number">[{source.n}]</span> {source.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="workspace-empty">Notes used in answers will appear here.</p>
            )}
          </section>
        </>
      )}
    </aside>
  );
}

/** Below this window width the panel cannot sit beside the conversation without squeezing it. */
export const WORKSPACE_MIN_WIDTH = 1400;

/** The owner's choice if they made one; otherwise open only where the window has room for it. */
export function defaultWorkspaceOpen(): boolean {
  try {
    const chosen = window.localStorage.getItem(WORKSPACE_KEY);
    if (chosen !== null) return chosen !== "closed";
  } catch {
    // No storage: fall back to the width.
  }
  return window.innerWidth >= WORKSPACE_MIN_WIDTH;
}

export function saveWorkspaceOpen(open: boolean): void {
  try {
    window.localStorage.setItem(WORKSPACE_KEY, open ? "open" : "closed");
  } catch {
    // The panel still works for this session when storage is unavailable.
  }
}

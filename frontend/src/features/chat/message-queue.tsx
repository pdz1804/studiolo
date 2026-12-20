import { useId, useLayoutEffect, useRef } from "react";
import { MAX_QUEUED, type QueuedMessage, type QueueState, queueFullText } from "./chat-logic";

type Action = "edit" | "remove" | "send-now";

type FocusTarget = { kind: "row"; id: string; action: Action } | { kind: "composer" };

type Props = {
  queue: QueueState;
  /** Why the queue is waiting, when it is. */
  reason?: string;
  /** Send now cannot run while a question, approval or budget question holds the chat. */
  sendNowDisabled?: boolean;
  onEdit: (item: QueuedMessage) => void;
  onRemove: (id: string) => void;
  onSendNow: (id: string) => void;
  onResume?: () => void;
  onFocusComposer?: () => void;
};

/** Short, distinct names for each row's buttons, so screen readers hear which message each acts on. */
function excerpts(items: QueuedMessage[]): Map<string, string> {
  const trimmed = items.map((item) => item.text.trim());
  const prefixes = trimmed.map((text) => text.slice(0, 40));
  const counts = new Map<string, number>();
  for (const prefix of prefixes) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  return new Map(
    items.map((item, index) => {
      const text = trimmed[index] ?? "";
      const prefix = prefixes[index] ?? "";
      const excerpt =
        (counts.get(prefix) ?? 0) > 1 ? text : text.length > 40 ? `${prefix}…` : prefix;
      return [item.id, excerpt];
    }),
  );
}

/** Messages typed while an answer streams, waiting above the box until their turn. */
export function MessageQueue({
  queue,
  reason,
  sendNowDisabled,
  onEdit,
  onRemove,
  onSendNow,
  onResume,
  onFocusComposer,
}: Props) {
  const section = useRef<HTMLElement>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const statusId = useId();

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.kind === "composer") {
      onFocusComposer?.();
      return;
    }
    const targetItem = queue.items.find((queued) => queued.id === target.id);
    const row = targetItem
      ? [...(section.current?.querySelectorAll<HTMLElement>("li[data-queue-id]") ?? [])].find(
          (li) => li.dataset.queueId === target.id,
        )
      : undefined;
    const button = row?.querySelector<HTMLElement>(`button[data-action="${target.action}"]`);
    if (button) {
      button.focus();
      return;
    }
    section.current?.querySelector<HTMLElement>('button[data-action="resume"]')?.focus();
    if (!section.current?.contains(document.activeElement)) onFocusComposer?.();
  }, [queue, onFocusComposer]);

  if (queue.items.length === 0) return null;
  const names = excerpts(queue.items);
  const full = queue.items.length >= MAX_QUEUED;

  function leaveRow(action: Action, item: QueuedMessage) {
    if (action === "edit") {
      pendingFocus.current = { kind: "composer" };
      return;
    }
    const at = queue.items.findIndex((queued) => queued.id === item.id);
    const remaining = queue.items.filter((queued) => queued.id !== item.id);
    const neighbour = remaining[at] ?? remaining[at - 1];
    pendingFocus.current = neighbour
      ? { kind: "row", id: neighbour.id, action }
      : { kind: "composer" };
  }

  return (
    <section className="queue" aria-label="Queued messages" ref={section}>
      <span className="sr" role="status" id={statusId}>
        {reason ?? ""}
      </span>
      <div className="queue-head">
        <b>Queued</b>
        <span className="queue-count">
          {queue.items.length} of {MAX_QUEUED}
        </span>
      </div>
      {reason && (
        <div className="queue-pause">
          <span aria-hidden="true">{reason}</span>
          {onResume && (
            <button
              type="button"
              className="btn sm"
              data-action="resume"
              onClick={() => {
                pendingFocus.current = { kind: "composer" };
                onResume();
              }}
            >
              Resume
            </button>
          )}
        </div>
      )}
      {full && <p className="queue-full">{queueFullText()}</p>}
      <ol className="queue-list">
        {queue.items.map((item) => (
          <li key={item.id} className="queue-item" data-queue-id={item.id}>
            <div className="queue-body">
              <span className="queue-tag">Not sent yet</span>
              <span className="queue-text">{item.text}</span>
              <span className="queue-meta">
                @{item.agentId}
                {item.skill ? ` · /${item.skill}` : ""}
              </span>
            </div>
            <div className="queue-actions">
              <button
                type="button"
                className="btn ghost sm"
                data-action="edit"
                aria-label={`Edit queued message: ${names.get(item.id) ?? item.text}`}
                onClick={() => {
                  leaveRow("edit", item);
                  onEdit(item);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="btn ghost sm"
                data-action="remove"
                aria-label={`Remove queued message: ${names.get(item.id) ?? item.text}`}
                onClick={() => {
                  leaveRow("remove", item);
                  onRemove(item.id);
                }}
              >
                Remove
              </button>
              <button
                type="button"
                className="btn sm"
                data-action="send-now"
                aria-label={`Send now: ${names.get(item.id) ?? item.text}`}
                aria-describedby={sendNowDisabled ? statusId : undefined}
                disabled={sendNowDisabled}
                onClick={() => {
                  leaveRow("send-now", item);
                  onSendNow(item.id);
                }}
              >
                Send now
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

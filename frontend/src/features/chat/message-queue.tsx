import { MAX_QUEUED, type QueuedMessage, type QueueState } from "./chat-logic";

type Props = {
  queue: QueueState;
  /** Why the queue is waiting, when it is. */
  reason?: string;
  onEdit: (item: QueuedMessage) => void;
  onRemove: (id: string) => void;
  onSendNow: (id: string) => void;
  onResume?: () => void;
};

/** Messages typed while an answer streams, waiting above the box until their turn. */
export function MessageQueue({ queue, reason, onEdit, onRemove, onSendNow, onResume }: Props) {
  if (queue.items.length === 0) return null;
  return (
    <section className="queue" aria-label="Queued messages">
      <div className="queue-head">
        <b>Queued</b>
        <span className="queue-count">
          {queue.items.length} of {MAX_QUEUED}
        </span>
      </div>
      {reason && (
        <div className="queue-pause">
          <span role="status">{reason}</span>
          {onResume && (
            <button type="button" className="btn sm" onClick={onResume}>
              Resume
            </button>
          )}
        </div>
      )}
      {queue.items.length >= MAX_QUEUED && (
        <p className="queue-full">
          At most {MAX_QUEUED} messages can wait. Send or remove one first.
        </p>
      )}
      <ol className="queue-list">
        {queue.items.map((item) => (
          <li key={item.id} className="queue-item">
            <div className="queue-body">
              <span className="queue-tag">Not sent yet</span>
              <span className="queue-text">{item.text}</span>
              <span className="queue-meta">
                @{item.agentId}
                {item.skill ? ` · /${item.skill}` : ""}
              </span>
            </div>
            <div className="queue-actions">
              <button type="button" className="btn ghost sm" onClick={() => onEdit(item)}>
                Edit
              </button>
              <button type="button" className="btn ghost sm" onClick={() => onRemove(item.id)}>
                Remove
              </button>
              <button type="button" className="btn sm" onClick={() => onSendNow(item.id)}>
                Send now
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

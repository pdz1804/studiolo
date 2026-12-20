import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type ThreadRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { refreshThreads, useThreads } from "./queries";
import { useChatQueues } from "./queue-store";

type Props = {
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  /** Agent a brand-new chat starts with. */
  newChatAgent: string;
};

function RenameForm({ thread, onDone }: { thread: ThreadRecord; onDone: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(thread.title);
  const rename = useMutation({
    mutationFn: () => api.renameThread(thread.id, title.trim()),
    onSuccess: async () => {
      await refreshThreads(client);
      onDone();
    },
    onError: (e) => toast(toApiError(e).message),
  });
  return (
    <form
      className="thread-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim()) rename.mutate();
      }}
    >
      <label className="sr" htmlFor={`rename-${thread.id}`}>
        Chat name
      </label>
      <input
        id={`rename-${thread.id}`}
        className="input"
        value={title}
        maxLength={120}
        onChange={(event) => setTitle(event.target.value)}
        // biome-ignore lint/a11y/noAutofocus: the field appears because the owner asked to rename
        autoFocus
      />
      <span className="form-acts">
        <button
          className="btn primary sm"
          type="submit"
          disabled={rename.isPending || !title.trim()}
        >
          Save name
        </button>
        <button className="btn ghost sm" type="button" onClick={onDone}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** The list of chats: open, start, rename, delete (with Undo) and restore. */
export function ThreadRail({ selected, onSelect, newChatAgent }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const threads = useThreads();
  const { clearQueue } = useChatQueues();
  const [renaming, setRenaming] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api.createThread(newChatAgent),
    onSuccess: async (thread) => {
      await refreshThreads(client);
      onSelect(thread.id);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const remove = useMutation({
    mutationFn: (thread: ThreadRecord) => api.deleteThread(thread.id),
    onSuccess: async (_, thread) => {
      await refreshThreads(client);
      clearQueue(thread.id);
      if (selected === thread.id) onSelect(undefined);
      toast(`"${thread.title}" moved to Trash. Undo with Ctrl+Z.`, {
        undo: () => {
          api
            .restoreThread(thread.id)
            .then(() => refreshThreads(client))
            .then(() => onSelect(thread.id))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const restore = useMutation({
    mutationFn: (thread: ThreadRecord) => api.restoreThread(thread.id),
    onSuccess: async (thread) => {
      await refreshThreads(client);
      onSelect(thread.id);
      toast(`Restored "${thread.title}"`);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const live = threads.data?.threads ?? [];
  const trashed = threads.data?.trashed ?? [];
  return (
    <nav className="rail" aria-label="Chats">
      <div className="rail-h">
        <span>Chats</span>
        <button
          className="btn ghost sm"
          type="button"
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          New chat
        </button>
      </div>
      {threads.isError && (
        <p className="err" role="alert">
          {toApiError(threads.error).message}
        </p>
      )}
      {live.map((thread) =>
        renaming === thread.id ? (
          <RenameForm key={thread.id} thread={thread} onDone={() => setRenaming(null)} />
        ) : (
          <div className="rail-row" key={thread.id}>
            <button
              type="button"
              className="rail-i two-line"
              aria-pressed={thread.id === selected}
              onClick={() => onSelect(thread.id)}
            >
              <span>{thread.title}</span>
              <span className="muted sm">
                {thread.tainted ? "Web content · " : ""}
                {formatDateTime(thread.updated)}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Rename ${thread.title}`}
              onClick={() => setRenaming(thread.id)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  d="M2 14l1-4 8-8 3 3-8 8z"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  fill="none"
                />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Delete ${thread.title}`}
              disabled={remove.isPending}
              onClick={() => remove.mutate(thread)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  d="M3 4h10M6 4V2h4v2M5 4l1 10h4l1-10"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  fill="none"
                />
              </svg>
            </button>
          </div>
        ),
      )}
      {!threads.isPending && live.length === 0 && (
        <div className="empty">
          <p>No chats yet. Press New chat and ask about your notes or tasks.</p>
        </div>
      )}
      {trashed.length > 0 && (
        <>
          <div className="rail-h sub">Recently deleted</div>
          {trashed.map((thread) => (
            <div className="rail-row" key={thread.id}>
              <span className="rail-i two-line">
                <span>{thread.title}</span>
              </span>
              <button
                type="button"
                className="btn ghost sm"
                aria-label={`Restore ${thread.title}`}
                disabled={restore.isPending}
                onClick={() => restore.mutate(thread)}
              >
                Restore
              </button>
            </div>
          ))}
        </>
      )}
    </nav>
  );
}

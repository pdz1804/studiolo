import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type TrashItem } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime, shortId } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { refreshBoard } from "../board/queries";
import { refreshLibrary, useTrash } from "../library/queries";

const KIND_LABEL = { note: "Note", collection: "Collection", task: "Task" } as const;

function TrashRow({ item }: { item: TrashItem }) {
  const client = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const target = { kind: item.kind, id: item.id };

  const restore = useMutation({
    mutationFn: () => api.restoreFromTrash(target),
    onSuccess: async () => {
      await Promise.all([refreshLibrary(client), refreshBoard(client)]);
      toast(`Restored "${item.title}"`);
    },
    onError: (e) => toast(toApiError(e).message),
  });

  const purge = useMutation({
    mutationFn: () => api.purgeFromTrash(target),
    onSuccess: async () => {
      await Promise.all([refreshLibrary(client), refreshBoard(client)]);
      toast(`"${item.title}" deleted for good`);
    },
    onError: (e) => {
      setConfirming(false);
      toast(toApiError(e).message);
    },
  });

  return (
    <tr>
      <td>
        <b>{item.title}</b> <span className="idf">{shortId(item.id)}</span>
      </td>
      <td>{KIND_LABEL[item.kind]}</td>
      <td>{formatDateTime(item.deleted_at)}</td>
      <td>
        {confirming ? (
          <span className="row-acts" role="alert">
            <span className="sm">Delete forever? This cannot be undone.</span>
            <button
              className="btn danger sm"
              type="button"
              disabled={purge.isPending}
              onClick={() => purge.mutate()}
            >
              Delete forever
            </button>
            <button className="btn ghost sm" type="button" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <span className="row-acts">
            <button
              className="btn sm"
              type="button"
              aria-label={`Restore ${item.title}`}
              disabled={restore.isPending}
              onClick={() => restore.mutate()}
            >
              Restore
            </button>
            <button
              className="btn ghost sm danger-txt"
              type="button"
              aria-label={`Delete ${item.title} forever`}
              onClick={() => setConfirming(true)}
            >
              Delete forever
            </button>
          </span>
        )}
      </td>
    </tr>
  );
}

export function TrashPage() {
  const trash = useTrash();
  const items = trash.data?.items ?? [];
  return (
    <section className="plain-v" aria-label="Trash">
      <div className="view-h">
        <h1 className="view-title">Trash</h1>
        <span className="muted">Deleted items stay here until you delete them for good.</span>
      </div>
      {trash.isError && (
        <p className="err" role="alert">
          {toApiError(trash.error).message}
        </p>
      )}
      {trash.isPending ? (
        <p className="muted">Loading Trash</p>
      ) : items.length === 0 ? (
        <div className="empty">
          <b>Trash is empty.</b>
          <p>
            When you delete a note, a task or a collection it lands here first, so nothing is lost
            by accident.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Type</th>
                <th>Deleted</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <TrashRow key={`${item.kind}-${item.id}`} item={item} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

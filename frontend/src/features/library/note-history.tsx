import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type NoteDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { refreshLibrary } from "./queries";

/** The saved versions of a note, newest first, each older one restorable. */
export function NoteHistory({ note }: { note: NoteDetail }) {
  const client = useQueryClient();
  const toast = useToast();
  const restore = useMutation({
    mutationFn: (version: number) =>
      api.restoreVersion({ id: note.id, version, expected_hash: note.content_hash }),
    onSuccess: async (_data, version) => {
      await refreshLibrary(client);
      toast(`Restored v${version} as a new version`);
    },
    onError: (e) => {
      const problem = toApiError(e);
      toast(
        problem.code === "conflict"
          ? "The note changed while you were looking. Reload it, then restore again."
          : problem.message,
      );
    },
  });
  if (note.history.length === 0) return <p className="muted">No saved versions yet.</p>;
  return (
    <ol className="history" aria-label="Versions">
      {note.history.map((v, index) => (
        <li key={v.version}>
          <span className="idf">v{v.version}</span> <b>{v.title}</b>
          <span className="muted sm">
            {" "}
            · {formatDateTime(v.created)} · {v.author}
            {v.reason ? ` · ${v.reason}` : ""}
            {index === 0 && " · current"}
          </span>
          {index > 0 && (
            <button
              className="btn ghost sm"
              type="button"
              disabled={restore.isPending}
              aria-label={`Restore version ${v.version}`}
              onClick={() => restore.mutate(v.version)}
            >
              Restore this version
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

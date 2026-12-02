import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { api, type NoteDetail } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDateTime } from "../../ui/format";
import { Tag } from "../../ui/tag";
import { useToast } from "../../ui/toast";
import { refreshBoard } from "../board/queries";

type Props = { note: NoteDetail; collectionName: string };

/** Start a task that keeps this note as the reason it exists, and open it for editing. */
function MakeTask({ note }: { note: NoteDetail }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const make = useMutation({
    mutationFn: () =>
      api.createTask({ title: `Act on: ${note.title}`.slice(0, 300), note_ids: [note.id] }),
    onSuccess: async (created) => {
      await refreshBoard(client);
      toast(`${created.ref} created from this note`);
      void navigate({ to: "/board", search: { task: created.id, edit: true } });
    },
    onError: (e) => toast(toApiError(e).message),
  });
  return (
    <button
      className="btn ghost sm"
      type="button"
      disabled={make.isPending}
      onClick={() => make.mutate()}
    >
      Make a task from this note
    </button>
  );
}

/** Every stored field of a note, nothing hidden. */
export function NoteDetails({ note, collectionName }: Props) {
  const snapshot = note.source;
  return (
    <dl className="fields" aria-label="All fields">
      <dt>ID</dt>
      <dd>
        <span className="idf">{note.id}</span>
      </dd>
      <dt>Status</dt>
      <dd>
        {note.status === "draft" ? <Tag kind="draft">Draft</Tag> : <Tag kind="ok">Accepted</Tag>}
      </dd>
      <dt>Collection</dt>
      <dd>{collectionName}</dd>
      <dt>Tags</dt>
      <dd>{note.tags.length ? note.tags.map((t) => <Tag key={t}>#{t}</Tag>) : "None"}</dd>
      <dt>Source</dt>
      <dd>
        {note.source_url ? (
          <>
            {snapshot?.title && <span>{snapshot.title}</span>}
            <br />
            <span className="muted sm">{note.source_url}</span>
          </>
        ) : (
          "Written by hand"
        )}
      </dd>
      <dt>Snapshot</dt>
      <dd>
        {snapshot ? (
          <>
            <span className="idf">{snapshot.id}</span>
            {snapshot.sha256 && (
              <>
                <br />
                <span className="idf">sha256 {snapshot.sha256.slice(0, 16)}</span>
              </>
            )}
          </>
        ) : (
          "None"
        )}
      </dd>
      <dt>Captured</dt>
      <dd>{formatDateTime(snapshot?.fetched_at)}</dd>
      <dt>Created</dt>
      <dd>{formatDateTime(note.created)}</dd>
      <dt>Updated</dt>
      <dd>{formatDateTime(note.updated)}</dd>
      <dt>Written by</dt>
      <dd>{note.author ?? "Unknown"}</dd>
      <dt>From the web</dt>
      <dd>
        {note.tainted ? "Yes. Anything an agent suggests from this note will ask you first." : "No"}
      </dd>
      <dt>Linked tasks</dt>
      <dd>
        {note.linked_tasks?.length ? (
          <ul className="linked-notes">
            {note.linked_tasks?.map((task) => (
              <li key={task.id}>
                <Link to="/board" search={{ task: task.id }} className="lnk">
                  <span className="idf">{task.ref}</span>&nbsp;{task.title}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          "None yet"
        )}
        <MakeTask note={note} />
      </dd>
      <dt>File</dt>
      <dd>
        <span className="idf">{note.path}</span>
      </dd>
      <dt>Content hash</dt>
      <dd>
        <span className="idf">{note.content_hash.slice(0, 16)}</span>
      </dd>
    </dl>
  );
}

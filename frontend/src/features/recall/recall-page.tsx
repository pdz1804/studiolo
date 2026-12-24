import { Link } from "@tanstack/react-router";

/** Recall: the study session starts here; for now it points to spaced review in the Library. */
export function RecallPage() {
  return (
    <div className="plain-v">
      <div className="view-h">
        <h1 className="view-title">Recall</h1>
      </div>
      <div className="empty">
        <b>No study session is open.</b>
        <p>
          Recall will ask a question before showing the note. For now, open a note in the Library
          and grade it with spaced review.
        </p>
        <Link to="/library" search={{}} className="btn sm">
          Open Library
        </Link>
      </div>
    </div>
  );
}

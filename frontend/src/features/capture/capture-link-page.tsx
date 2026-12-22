import { Link, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useCaptures } from "./capture-context";

/** Where a `studiolo://capture` link lands: prefill the capture field and wait for Capture. */
export function CaptureLinkPage() {
  const { url } = useSearch({ from: "/capture" });
  const { draft, setDraft } = useCaptures();

  useEffect(() => {
    if (url) setDraft(url);
  }, [url, setDraft]);

  return (
    <div className="capture-page">
      <div className="view-h">
        <h1 className="view-title" tabIndex={-1}>
          Capture
        </h1>
      </div>
      {url ? (
        <p className="muted" data-testid="capture-link-hint">
          The link is in the capture field above. Nothing is saved until you press Capture.
        </p>
      ) : (
        <p className="muted">
          Open a capture link from your browser to put a page address in the capture field.
        </p>
      )}
      {draft && (
        <p className="muted sm">
          <Link to="/library" search={{}} className="lnk">
            Go to Library
          </Link>
        </p>
      )}
    </div>
  );
}

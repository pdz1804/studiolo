import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { type TrackedCapture, useCaptures } from "./capture-context";
import "./capture-strip.css";

/** The topbar field: paste a link, press Capture. */
export function CaptureForm() {
  const { submit } = useCaptures();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const url = value.trim();
    if (!url) return;
    setBusy(true);
    const ok = await submit(url);
    setBusy(false);
    if (ok) setValue("");
  }

  return (
    <form className="capture" onSubmit={onSubmit}>
      <label className="sr" htmlFor="cap">
        Link to capture
      </label>
      <input
        className="input"
        id="cap"
        type="url"
        placeholder="Paste a link to capture"
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button className="btn" type="submit" disabled={busy}>
        Capture
      </button>
    </form>
  );
}

function statusText(c: TrackedCapture): string {
  if (c.status === "failed") return `failed: ${c.error ?? "the page could not be fetched"}`;
  if (c.status === "waiting_for_budget") return "waiting for budget";
  if (c.status === "fetched" && c.draftCount > 0) return `drafted (${c.draftCount})`;
  if (c.stalled) {
    return c.status === "fetched"
      ? "Fetched, waiting for a drafting model (Settings)"
      : "taking longer than expected, still waiting";
  }
  if (c.status === "queued") return "queued";
  if (c.status === "fetching") return "fetching the page";
  return "fetched, waiting for the drafting agent";
}

/** Live status of the captures started in this session. */
export function CaptureStrip() {
  const { captures, dismiss } = useCaptures();
  if (captures.length === 0) return null;
  return (
    <ul className="capture-strip" aria-label="Captures in progress">
      {captures.map((c) => (
        <li key={c.snapshotId} className={c.status === "failed" ? "cs failed" : "cs"}>
          <span className="cs-url">{c.title ?? c.url}</span>
          <span className="cs-state" data-testid="capture-state">
            {statusText(c)}
          </span>
          {c.status === "fetched" && c.draftCount > 0 && (
            <Link to="/library" search={{ c: "review" }} className="lnk strong">
              Open To review
            </Link>
          )}
          {c.status === "fetched" && c.draftCount === 0 && c.stalled && (
            <Link to="/settings" className="lnk strong">
              Open Settings
            </Link>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={`Dismiss capture of ${c.url}`}
            onClick={() => dismiss(c.snapshotId)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}

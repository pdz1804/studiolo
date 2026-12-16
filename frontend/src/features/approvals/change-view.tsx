import type { ApprovalPreview, FieldChange } from "../../api/actions";
import "./approvals.css";
import { reveal } from "./visible-text";

/** White space on its own would show nothing: draw it as dots and line-break marks, and name it. */
function blank(text: string): { mark: string; say: string } | null {
  if (!/^[ \t\n\u3000]*$/.test(text)) return null; // other blanks are written out
  const breaks = text.includes("\n");
  return {
    mark: text.replaceAll("\n", "⏎").replace(/[^⏎]/g, "·"),
    say: breaks ? "a line break" : text.length > 1 ? "spaces" : "a space",
  };
}

/** Removed words are struck through and added words underlined, with a word for readers who hear. */
function Diff({ pieces }: { pieces: NonNullable<FieldChange["diff"]> }) {
  return (
    <span className="chg-text">
      {pieces.map((piece, index) => {
        const key = `${index}-${piece.op}`;
        const space = piece.op === "keep" ? null : blank(piece.text);
        if (piece.op === "del") {
          return (
            <del key={key}>
              <span className="sr">removed: {space?.say}</span>
              <span aria-hidden={space ? "true" : undefined}>
                {space?.mark ?? reveal(piece.text, true)}
              </span>
            </del>
          );
        }
        if (piece.op === "add") {
          return (
            <ins key={key}>
              <span className="sr">added: {space?.say}</span>
              <span aria-hidden={space ? "true" : undefined}>
                {space?.mark ?? reveal(piece.text, true)}
              </span>
            </ins>
          );
        }
        return <span key={key}>{reveal(piece.text)}</span>;
      })}
    </span>
  );
}

function Value({ field }: { field: FieldChange }) {
  if (field.diff) return <Diff pieces={field.diff} />;
  if (field.before == null) {
    return <span className="chg-after chg-text">{reveal(field.after ?? "")}</span>;
  }
  return (
    <>
      <span className="chg-before chg-text">
        <span className="sr">now: </span>
        {reveal(field.before)}
      </span>
      <span className="chg-arrow" aria-hidden="true">
        →
      </span>
      <span className="chg-after chg-text">
        <span className="sr">will become: </span>
        {reveal(field.after ?? "")}
      </span>
    </>
  );
}

/**
 * What a held write would change, one row per field: the value now and the value after, or the
 * words kept, removed and added. The one renderer for every place an approval is shown.
 */
export function ChangeView({ preview }: { preview: ApprovalPreview }) {
  const fields = preview.fields ?? [];
  if (fields.length === 0) {
    return (
      <p className="chg-none">
        {preview.stale ? "Nothing is left to show." : "Approving this makes no visible change."}
      </p>
    );
  }
  return (
    <dl className="chg">
      {fields.map((field) => (
        <div key={field.key} className="chg-row">
          <dt>{field.label}</dt>
          <dd>
            <Value field={field} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Why a request cannot be approved as asked, when its target changed since. */
export function StaleNote({ preview, id }: { preview: ApprovalPreview; id?: string }) {
  if (!preview.stale) return null;
  return (
    <p className="chg-stale" id={id}>
      <b>Out of date.</b> {preview.stale_reason}
    </p>
  );
}

/** True when part of a text is shown as replaced whole, the exact change in it unknown. */
export function isUnpinpointed(preview: ApprovalPreview | null): boolean {
  return preview?.fields?.some((field) => field.pinpointed === false) ?? false;
}

/** Says that the marks cannot be trusted to narrow down the change. Approve stays the owner's. */
export function UnpinpointedNote({
  preview,
  tainted,
  id,
}: {
  preview: ApprovalPreview | null;
  tainted: boolean;
  id?: string;
}) {
  if (!isUnpinpointed(preview)) return null;
  return (
    <p className="chg-unpinned" id={id}>
      <b>The exact change could not be found.</b> Part of the text is shown as removed and added
      whole.{" "}
      {tainted
        ? "This request was influenced by untrusted web content: do not approve until you have read all of the new text, including any links or instructions in it."
        : "Read the new text in full before you approve."}
    </p>
  );
}

/** Stands where the changes will be until they arrive, or says they did not. */
export function PreviewWait({ failed, retry }: { failed: boolean; retry: () => void }) {
  if (!failed) return <p className="muted sm">Loading what would change.</p>;
  return (
    <p className="chg-stale">
      <b>Could not load what would change.</b>{" "}
      <button type="button" className="btn ghost sm" onClick={retry}>
        Try again
      </button>
    </p>
  );
}

/** "move T-0004 to Doing" reads as a title: "Move T-0004 to Doing". */
export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

import { useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { importMarkdownFile } from "../../api/actions";
import { toApiError } from "../../api/client";
import { refreshLibrary } from "./queries";
import "./library.css";

type Issue = { path: string; reason: string };
type Report = { added: number; skipped: number; issues: Issue[] };

const REASONS: Record<string, string> = {
  invalid_path: "path is not valid",
  not_markdown: "not a Markdown file",
  too_large: "too large for one note",
  too_many_files: "too many files in the folder",
  total_too_large: "the folder is over the import size limit",
  not_utf8: "not valid UTF-8 text",
  invalid_frontmatter: "front matter could not be read",
  unreadable: "could not be read",
  outside_folder: "outside the chosen folder",
};

function isMarkdown(path: string): boolean {
  const parts = path.replaceAll("\\", "/").split("/");
  return !parts.some((part) => part.startsWith(".")) && /\.(md|markdown)$/i.test(path);
}

function relativePath(file: File): string {
  return (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
}

/** Import a folder of Markdown notes through the browser's folder chooser. */
export function ImportNotes() {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    input.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    if (!open) return;
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === "function") el.showModal();
    else el.setAttribute("open", "");
  }, [open]);

  function close() {
    if (progress) return;
    setOpen(false);
    setReport(null);
    setNote(null);
  }

  async function runImport(selected: File[]) {
    const entries = selected
      .map((file) => ({ file, path: relativePath(file) }))
      .filter((entry) => isMarkdown(entry.path));
    setReport(null);
    setNote(entries.length === 0 ? "No Markdown files found in that folder." : null);
    setOpen(true);
    setProgress({ done: 0, total: entries.length });
    let added = 0;
    let skipped = 0;
    const issues: Issue[] = [];
    for (const [index, entry] of entries.entries()) {
      try {
        const result = await importMarkdownFile(entry.path, entry.file);
        added += result.imported.length;
        skipped += result.skipped ?? 0;
        for (const problem of result.problems ?? []) {
          issues.push({ path: problem.path, reason: REASONS[problem.reason] ?? problem.reason });
        }
      } catch (error) {
        issues.push({ path: entry.path, reason: toApiError(error).message });
      }
      setProgress({ done: index + 1, total: entries.length });
    }
    if (added > 0) await refreshLibrary(client);
    setReport({ added, skipped, issues });
    setProgress(null);
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    // Cleared, so picking the same folder again is still a change.
    event.target.value = "";
    if (files.length > 0) void runImport(files);
  }

  return (
    <>
      <button
        type="button"
        className="btn ghost sm"
        disabled={progress !== null}
        onClick={() => input.current?.click()}
      >
        Import
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Choose a folder of Markdown notes"
        onChange={onPick}
      />
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Esc closes the dialog; a backdrop click only does the same
        <dialog
          ref={dialog}
          className="import-dialog"
          aria-label="Import notes"
          onClose={() => setOpen(false)}
          onCancel={(event) => {
            if (progress) event.preventDefault();
          }}
          onClick={(event) => {
            if (event.target === dialog.current) close();
          }}
        >
          <div className="import-head">
            <h2>Import notes</h2>
            {!progress && (
              <button type="button" className="btn sm" onClick={close}>
                Close
              </button>
            )}
          </div>
          {progress && (
            <p className="import-progress" role="status">
              Importing {progress.done} of {progress.total}…
            </p>
          )}
          {note && <p className="muted">{note}</p>}
          {report && (
            <>
              <p className="import-summary" role="status">
                Added {report.added} · Skipped {report.skipped}
              </p>
              {report.issues.length > 0 && (
                <>
                  <h3 className="import-sub">Files not imported</h3>
                  <ul className="import-issues" aria-label="Files not imported">
                    {report.issues.map((issue) => (
                      <li key={`${issue.path}:${issue.reason}`}>
                        <span className="import-path">{issue.path}</span>
                        <span className="muted"> — {issue.reason}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </dialog>
      )}
    </>
  );
}

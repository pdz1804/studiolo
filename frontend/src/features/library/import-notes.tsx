import { useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { importMarkdownFile } from "../../api/actions";
import { toApiError } from "../../api/client";
import { refreshLibrary } from "./queries";
import "./library.css";

type Issue = { path: string; reason: string };
type Report = { added: number; skipped: number; issues: Issue[]; refreshError?: string };

const MAX_FILES = 5000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const TOO_MANY_FILES = "too many files in the folder";
const TOTAL_TOO_LARGE = "the folder is over the import size limit";

const REASONS: Record<string, string> = {
  invalid_path: "path is not valid",
  not_markdown: "not a Markdown file",
  too_large: "too large for one note",
  too_many_files: TOO_MANY_FILES,
  total_too_large: TOTAL_TOO_LARGE,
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
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (!relative) return file.name;
  const parts = relative.replaceAll("\\", "/").replace(/^\/+/, "").split("/");
  return parts.length > 1 ? parts.slice(1).join("/") : file.name;
}

/** Import a folder of Markdown notes through the browser's folder chooser. */
export function ImportNotes() {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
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
    const el = dialog.current;
    if (el?.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
    setOpen(false);
    setReport(null);
    setNote(null);
    trigger.current?.focus();
  }

  async function runImport(selected: File[]) {
    if (busy.current) return;
    const entries = selected
      .map((file) => ({ file, path: relativePath(file) }))
      .filter((entry) => isMarkdown(entry.path));
    setReport(null);
    if (entries.length === 0) {
      setNote("No Markdown files found in that folder.");
      setOpen(true);
      setProgress(null);
      return;
    }
    setNote(null);
    setOpen(true);
    busy.current = true;
    setProgress({ done: 0, total: entries.length });
    let added = 0;
    let skipped = 0;
    let refreshError: string | undefined;
    const issues: Issue[] = [];
    let count = 0;
    let bytes = 0;
    try {
      for (const [index, entry] of entries.entries()) {
        const size = entry.file.size;
        if (count >= MAX_FILES) {
          issues.push({ path: entry.path, reason: TOO_MANY_FILES });
        } else if (bytes + size > MAX_TOTAL_BYTES) {
          issues.push({ path: entry.path, reason: TOTAL_TOO_LARGE });
        } else {
          count += 1;
          bytes += size;
          try {
            const result = await importMarkdownFile(entry.path, entry.file);
            added += result.imported.length;
            skipped += result.skipped ?? 0;
            for (const problem of result.problems ?? []) {
              issues.push({
                path: problem.path,
                reason: REASONS[problem.reason] ?? problem.reason,
              });
            }
          } catch (error) {
            issues.push({ path: entry.path, reason: toApiError(error).message });
          }
        }
        setProgress({ done: index + 1, total: entries.length });
      }
      if (added > 0) {
        try {
          await refreshLibrary(client);
        } catch (error) {
          refreshError = toApiError(error).message;
        }
      }
    } finally {
      setReport({ added, skipped, issues, refreshError });
      setProgress(null);
      busy.current = false;
    }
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
        ref={trigger}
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
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          onCancel={(event) => {
            if (progress) event.preventDefault();
          }}
          onClick={(event) => {
            const el = dialog.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const { clientX: x, clientY: y } = event;
            if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) close();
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
              {report.refreshError && (
                <p className="err" role="alert">
                  Notes were added, but the Library could not refresh: {report.refreshError}
                </p>
              )}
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

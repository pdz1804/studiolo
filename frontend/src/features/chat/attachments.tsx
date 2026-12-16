import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { api, type ChatFile, chatFileUrl, uploadChatFile } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";

/** The server's limit: a bigger file is refused here, before its bytes travel. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** A hint for the file picker only. The server decides what may be attached. */
const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv,.png,.jpg,.jpeg,.gif,.webp";
export const FILE_KINDS = "PDF, Word, text, Markdown, CSV or images, up to 20 MB each";

/** One file the owner just picked, dropped or pasted, until the next message is sent. */
export type Upload = {
  key: number;
  threadId: string;
  name: string;
  size: number;
  state: "uploading" | "added" | "failed";
  percent: number;
  /** Why it was not added. */
  reason?: string;
  fileId?: string;
};

const filesKey = (threadId: string) => ["thread", threadId, "files"] as const;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Every upload of the page, each tied to its chat. It lives above the conversation, so changing
 * chats neither loses an upload nor shows it in the wrong one.
 */
export function useUploads() {
  const client = useQueryClient();
  const toast = useToast();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const nextKey = useRef(0);

  const patch = useCallback((key: number, change: Partial<Upload>) => {
    setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...change } : u)));
  }, []);

  const add = useCallback(
    (threadId: string, files: File[]) => {
      for (const file of files) {
        nextKey.current += 1;
        const key = nextKey.current;
        const tooBig = file.size > MAX_FILE_BYTES;
        setUploads((all) => [
          ...all,
          {
            key,
            threadId,
            name: file.name,
            size: file.size,
            state: tooBig ? "failed" : "uploading",
            percent: 0,
            reason: tooBig ? "The file is larger than 20 MB" : undefined,
          },
        ]);
        if (tooBig) continue;
        uploadChatFile(threadId, file, (percent) => patch(key, { percent }))
          .then((saved) => {
            patch(key, { state: "added", fileId: saved.id, name: saved.name });
            return client.invalidateQueries({ queryKey: filesKey(threadId) });
          })
          .catch((e) => patch(key, { state: "failed", reason: capital(toApiError(e).message) }));
      }
    },
    [client, patch],
  );

  const dismiss = useCallback((key: number) => {
    setUploads((all) => all.filter((u) => u.key !== key));
  }, []);

  const remove = useCallback(
    async (threadId: string, fileId: string) => {
      try {
        await api.removeChatFile(threadId, fileId);
        setUploads((all) => all.filter((u) => u.fileId !== fileId));
      } catch (e) {
        toast(toApiError(e).message);
      }
      await client.invalidateQueries({ queryKey: filesKey(threadId) });
    },
    [client, toast],
  );

  /** A message was sent: finished rows leave the message box; uploads still running stay. */
  const sent = useCallback((threadId: string) => {
    setUploads((all) => all.filter((u) => u.threadId !== threadId || u.state === "uploading"));
  }, []);

  return { uploads, add, dismiss, remove, sent };
}

/** What the message box and the workspace can do with the open chat's files. */
export type ChatAttachments = {
  threadId: string;
  uploads: Upload[];
  add: (files: File[]) => void;
  dismiss: (key: number) => void;
  remove: (fileId: string) => Promise<void>;
  sent: () => void;
};

export const AttachmentsContext = createContext<ChatAttachments | null>(null);
export const useAttachments = () => useContext(AttachmentsContext);

function FileIcon() {
  return (
    <svg className="file-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 3h8l4 4v14H6zM14 3v4h4" />
    </svg>
  );
}

function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-btn" aria-label={`Remove ${name}`} onClick={onClick}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </button>
  );
}

/** A button that opens the file picker. */
export function FilePicker({
  label,
  onFiles,
}: {
  label: string;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn sm attach-btn" onClick={() => input.current?.click()}>
        <svg className="file-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8L10 17a1.8 1.8 0 0 1-2.5-2.5l7.5-7.5" />
        </svg>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Cleared, so picking the same file again is still a change.
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/** The files being attached, above the message box. */
export function UploadList({ attachments }: { attachments: ChatAttachments }) {
  const { uploads } = attachments;
  if (uploads.length === 0) return null;
  const last = [...uploads].reverse().find((u) => u.state !== "uploading");
  return (
    <>
      <ul className="uploads" aria-label="Files being attached">
        {uploads.map((upload) => (
          <li key={upload.key}>
            <FileIcon />
            <span className="file-text">
              <b>{upload.name}</b>
              {upload.state === "uploading" ? (
                <>
                  <small>Adding, {upload.percent}% sent</small>
                  <progress max={100} value={upload.percent} aria-label={`Adding ${upload.name}`} />
                </>
              ) : (
                <small>{upload.state === "failed" ? upload.reason : formatSize(upload.size)}</small>
              )}
            </span>
            {upload.state === "added" && <span className="tag ok">Added</span>}
            {upload.state === "failed" && <span className="tag web">Not added</span>}
            {upload.state !== "uploading" && (
              <RemoveButton
                name={upload.name}
                onClick={() => {
                  if (upload.fileId) void attachments.remove(upload.fileId);
                  else attachments.dismiss(upload.key);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <p className="sr" role="status">
        {last &&
          (last.state === "added"
            ? `${last.name} added.`
            : `${last.name} not added. ${last.reason}`)}
      </p>
    </>
  );
}

/** The workspace's list of everything attached to this chat: download, remove, add. */
export function AttachmentsSection() {
  const attachments = useAttachments();
  const threadId = attachments?.threadId ?? "";
  const files = useQuery({
    queryKey: filesKey(threadId),
    queryFn: () => api.chatFiles(threadId),
    enabled: Boolean(threadId),
  });
  if (!attachments) return null;
  const list: ChatFile[] = files.data?.files ?? [];
  return (
    <section className="workspace-section" aria-labelledby="workspace-files">
      <div className="workspace-section-heading">
        <h3 id="workspace-files">Attachments</h3>
        <span>{list.length}</span>
      </div>
      {files.isError ? (
        <p className="err" role="alert">
          {toApiError(files.error).message}
        </p>
      ) : list.length > 0 ? (
        <>
          <ul className="workspace-list workspace-files">
            {list.map((file) => (
              <li key={file.id}>
                <FileIcon />
                <span className="file-text">
                  <a href={chatFileUrl(threadId, file.id)} download={file.name}>
                    {file.name}
                  </a>
                  <small>{formatSize(file.size_bytes)}</small>
                </span>
                <RemoveButton name={file.name} onClick={() => void attachments.remove(file.id)} />
              </li>
            ))}
          </ul>
          <p className="workspace-empty">Only this chat can use these files.</p>
        </>
      ) : (
        <p className="workspace-empty">
          {files.isPending ? "Loading files…" : "Files you attach to this chat will appear here."}
        </p>
      )}
      <div>
        <FilePicker label="Add a file" onFiles={attachments.add} />
      </div>
    </section>
  );
}

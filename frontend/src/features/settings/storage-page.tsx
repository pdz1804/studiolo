import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatCount } from "../chat/usage-format";
import { SettingsLayout } from "./settings-layout";
import "./storage.css";

const searchKey = ["settings", "search"] as const;
const storageKey = ["settings", "storage"] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function SearchSection() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: searchKey,
    queryFn: api.searchMeaning,
    refetchInterval: (query) => (query.state.data?.downloading ? 1000 : false),
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => api.setSearchMeaning(enabled),
    onSuccess: (data) => client.setQueryData(searchKey, data),
  });
  const error = query.error ?? change.error;
  const data = query.data;
  const total = data ? formatBytes(data.total_bytes) : "";
  const meaning = data?.enabled && data.model_ready;
  return (
    <section className="settings-section" aria-labelledby="search-h">
      <h3 id="search-h">Search</h3>
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
      <div className="settings-card storage-search">
        <div className="storage-search-row">
          <div className="storage-search-main">
            <label htmlFor="search-meaning" className="storage-search-label">
              Search notes by meaning
            </label>
            <p className="muted sm" id="search-meaning-help">
              Finds notes across languages, even when the words are different. Downloads a local
              model once{total ? ` (${total})` : ""} and keeps it on this computer. Off searches by
              keyword only.
            </p>
          </div>
          <input
            id="search-meaning"
            className="storage-switch"
            type="checkbox"
            role="switch"
            aria-checked={data?.enabled ?? false}
            checked={data?.enabled ?? false}
            disabled={!data || change.isPending}
            aria-describedby="search-meaning-help"
            onChange={(event) => change.mutate(event.target.checked)}
          />
        </div>
        {data && (
          <div className="storage-search-row storage-search-mode">
            <span className="storage-search-label">Search now uses</span>
            <span className="storage-mode-badge">
              {meaning ? "Keyword and meaning" : "Keyword"}
            </span>
          </div>
        )}
        {data?.enabled && !data.model_ready && data.downloading && (
          <div className="storage-search-state" role="status">
            <progress
              max={data.total_bytes || 1}
              value={Math.min(data.downloaded_bytes, data.total_bytes)}
              aria-label="Downloading the search model"
            />
            <p className="muted sm">
              Downloading the search model: {formatBytes(data.downloaded_bytes)} of{" "}
              {formatBytes(data.total_bytes)}.
            </p>
          </div>
        )}
        {data?.enabled && !data.model_ready && !data.downloading && (
          <div className="storage-search-state">
            <p className="err" role="alert">
              The search model could not be downloaded{data.error ? `: ${data.error}` : ""}.
            </p>
            <button
              type="button"
              className="btn sm"
              disabled={change.isPending}
              onClick={() => change.mutate(true)}
            >
              {change.isPending ? "Retrying" : "Retry"}
            </button>
          </div>
        )}
        {data?.enabled && data.model_ready && (
          <div className="storage-search-state">
            <p className="muted sm" role="status">
              Search by meaning is on. Notes are embedded in the background; keyword search works
              meanwhile.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function StorageSection() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: storageKey, queryFn: api.storageUsage });
  const backup = useMutation({
    mutationFn: api.backupStorage,
    onSuccess: () => client.invalidateQueries({ queryKey: storageKey }),
  });
  const error = query.error ?? backup.error;
  const data = query.data;
  const total = data ? data.vault_bytes + data.attachments_bytes + data.database_bytes : 0;
  const share = (bytes: number) => (total > 0 ? `${(bytes / total) * 100}%` : "0%");
  return (
    <section className="storage-section" aria-label="Storage space">
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
      {backup.data && (
        <p role="status" className="status status-ok">
          Saved {backup.data.filename} ({formatBytes(backup.data.size_bytes)}) to{" "}
          <span className="idf">{backup.data.path}</span>
        </p>
      )}
      {query.isPending && <p className="muted">Reading storage.</p>}
      {data && (
        <>
          <div className="storage-summary">
            <div className="storage-summary-head">
              <p className="storage-total">{formatBytes(total)} used</p>
              <span className="muted sm">on this computer</span>
            </div>
            <div
              className="storage-bar"
              role="img"
              aria-label={`Storage by kind: ${formatBytes(data.vault_bytes)} notes, ${formatBytes(data.attachments_bytes)} attachments, ${formatBytes(data.database_bytes)} database`}
            >
              <span className="storage-bar-notes" style={{ width: share(data.vault_bytes) }} />
              <span
                className="storage-bar-attachments"
                style={{ width: share(data.attachments_bytes) }}
              />
              <span
                className="storage-bar-database"
                style={{ width: share(data.database_bytes) }}
              />
            </div>
            <ul className="storage-legend" aria-label="Storage by kind">
              <li>
                <span className="storage-dot storage-dot-notes" aria-hidden="true" />
                Notes <span className="storage-legend-size">{formatBytes(data.vault_bytes)}</span>
              </li>
              <li>
                <span className="storage-dot storage-dot-attachments" aria-hidden="true" />
                Attachments{" "}
                <span className="storage-legend-size">{formatBytes(data.attachments_bytes)}</span>
              </li>
              <li>
                <span className="storage-dot storage-dot-database" aria-hidden="true" />
                Database{" "}
                <span className="storage-legend-size">{formatBytes(data.database_bytes)}</span>
              </li>
            </ul>
          </div>
          <ul className="settings-card settings-list" aria-label="Storage">
            <li className="settings-row">
              <span className="settings-row-main">
                <span className="settings-row-title">Notes</span>
                <span className="muted sm">
                  {formatCount(data.vault_notes)} Markdown{" "}
                  {data.vault_notes === 1 ? "file" : "files"} in your vault folder
                </span>
              </span>
              <span className="settings-row-meta">
                <Link to="/library" className="btn sm">
                  Open
                </Link>
              </span>
            </li>
            <li className="settings-row">
              <span className="settings-row-main">
                <span className="settings-row-title">Attachments</span>
                <span className="muted sm">
                  {formatCount(data.attachments_files)}{" "}
                  {data.attachments_files === 1 ? "file" : "files"} in{" "}
                  {formatCount(data.attachment_chats)}{" "}
                  {data.attachment_chats === 1 ? "chat" : "chats"}
                </span>
              </span>
              <span className="settings-row-meta">
                <Link to="/chat" className="btn sm">
                  Manage
                </Link>
              </span>
            </li>
            <li className="settings-row">
              <span className="settings-row-main">
                <span className="settings-row-title">Chats, tasks and history</span>
                <span className="muted sm">The Studiolo database</span>
              </span>
              <span className="settings-row-meta">
                <button
                  type="button"
                  className="btn sm"
                  disabled={backup.isPending}
                  onClick={() => backup.mutate()}
                >
                  {backup.isPending ? "Backing up" : "Back up"}
                </button>
              </span>
            </li>
          </ul>
        </>
      )}
    </section>
  );
}

export function StoragePage() {
  return (
    <SettingsLayout>
      <div className="settings-page storage-page">
        <header className="settings-intro">
          <h2 className="settings-title">Storage &amp; search</h2>
          <p className="muted">Where your things are kept and how they are found.</p>
        </header>
        <StorageSection />
        <SearchSection />
      </div>
    </SettingsLayout>
  );
}

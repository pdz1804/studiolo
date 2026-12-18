import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { HealthStatus } from "../health/health-status";
import { ProfilesPanel } from "./profiles-panel";
import { SettingsLayout } from "./settings-layout";

/** Read-only for now: what this server is, where the vault is, and how search runs. */
export function SettingsPage() {
  const info = useQuery({ queryKey: ["system-info"], queryFn: api.systemInfo });
  return (
    <SettingsLayout>
      <div className="view-h">
        <h2 className="view-title">Models</h2>
        <span className="muted">Model profiles, keys and this installation.</span>
      </div>
      <HealthStatus />
      <ProfilesPanel />
      {info.isError && (
        <p className="err" role="alert">
          {toApiError(info.error).message}
        </p>
      )}
      {info.data && (
        <dl className="fields settings-fields" aria-label="This installation">
          <dt>Version</dt>
          <dd>{info.data.version}</dd>
          <dt>Vault folder</dt>
          <dd>
            <span className="idf">{info.data.vault_path}</span>
          </dd>
          <dt>Search</dt>
          <dd>
            {info.data.search_mode === "hybrid" ? "Keyword and meaning" : "Keyword"}
            <br />
            <span className="muted sm">{info.data.vector_detail}</span>
          </dd>
          <dt>Actions</dt>
          <dd>{info.data.action_count}</dd>
        </dl>
      )}
    </SettingsLayout>
  );
}

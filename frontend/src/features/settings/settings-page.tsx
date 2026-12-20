import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { HealthStatus } from "../health/health-status";
import { ModelsSettings } from "./models-settings";
import { ProfilesPanel } from "./profiles-panel";
import { SettingsLayout } from "./settings-layout";

/** Models: providers and keys, which profile does what, thinking, and this installation. */
export function SettingsPage() {
  const info = useQuery({ queryKey: ["system-info"], queryFn: api.systemInfo });
  return (
    <SettingsLayout>
      <ModelsSettings />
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

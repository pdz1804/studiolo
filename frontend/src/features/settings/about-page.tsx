import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { fetchHealth, toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { SettingsLayout } from "./settings-layout";
import "./about.css";

const LINKS = [
  {
    label: "GitHub repository",
    href: "https://github.com/pdz1804/studiolo",
    hint: "Source code, issues and discussions",
  },
  {
    label: "Releases and release notes",
    href: "https://github.com/pdz1804/studiolo/releases",
    hint: "What changed in each version",
  },
  {
    label: "MIT license",
    href: "https://github.com/pdz1804/studiolo/blob/main/LICENSE",
    hint: "How you may use and share Studiolo",
  },
  {
    label: "Third-party notices",
    href: "https://github.com/pdz1804/studiolo/blob/main/THIRD_PARTY_NOTICES.md",
    hint: "Libraries and assets Studiolo ships",
  },
] as const;

function ApiStatus() {
  const health = useQuery({ queryKey: ["health"], queryFn: fetchHealth });
  if (health.isPending) {
    return (
      <span className="about-status about-status-check" role="status">
        Checking
      </span>
    );
  }
  if (health.isError || health.data.status !== "ok") {
    return (
      <span className="about-status about-status-bad" role="status">
        <span className="sr">API: </span>
        <span>Unreachable</span>
      </span>
    );
  }
  return (
    <span className="about-status about-status-ok" role="status">
      <span className="sr">API: </span>
      <span>Running</span>
    </span>
  );
}

export function AboutPage() {
  const info = useQuery({ queryKey: ["system-info"], queryFn: api.systemInfo });
  const toast = useToast();

  async function copyVaultPath() {
    if (!info.data) return;
    try {
      await navigator.clipboard.writeText(info.data.vault_path);
      toast("Vault folder path copied");
    } catch {
      toast("Could not reach the clipboard. Select the path and copy it by hand.");
    }
  }

  return (
    <SettingsLayout>
      <div className="about-page">
        <header className="about-intro">
          <h2 className="about-title">About</h2>
          <p className="muted">Your private study on this computer.</p>
        </header>
        {info.isError && (
          <p className="err" role="alert">
            {toApiError(info.error).message}
          </p>
        )}
        {info.data && (
          <>
            <section className="about-app" aria-labelledby="about-app-h">
              <span className="about-mark" aria-hidden="true">
                S
              </span>
              <div className="about-app-text">
                <h3 id="about-app-h">
                  Studiolo <span className="about-version">{info.data.version}</span>
                </h3>
                <p className="muted sm">
                  Updates install quietly when the app starts. Release notes are published on the
                  release page.
                </p>
              </div>
              <ApiStatus />
            </section>
            <div className="about-card">
              <dl className="about-rows" aria-label="This installation">
                <div className="about-row">
                  <dt>Vault folder</dt>
                  <dd className="about-row-value">
                    <span className="idf about-path">{info.data.vault_path}</span>
                    <button type="button" className="btn sm" onClick={copyVaultPath}>
                      Copy path
                    </button>
                  </dd>
                </div>
                <div className="about-row">
                  <dt>Search</dt>
                  <dd className="about-row-value">
                    <span className="about-search-mode">
                      {info.data.search_mode === "hybrid" ? "Keyword and meaning" : "Keyword"}
                    </span>
                    <span className="muted sm">{info.data.vector_detail}</span>
                  </dd>
                </div>
                <div className="about-row">
                  <dt>Actions</dt>
                  <dd>{info.data.action_count}</dd>
                </div>
              </dl>
            </div>
          </>
        )}
        <section className="about-section" aria-labelledby="about-links-h">
          <h3 id="about-links-h">Links</h3>
          <ul className="about-links" aria-label="Links">
            {LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noreferrer" className="lnk">
                  {link.label}
                </a>
                <span className="muted sm">{link.hint}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SettingsLayout>
  );
}

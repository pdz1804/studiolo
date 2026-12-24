import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { HealthStatus } from "../health/health-status";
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

export function AboutPage() {
  const info = useQuery({ queryKey: ["system-info"], queryFn: api.systemInfo });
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
          <section className="about-section" aria-labelledby="about-app-h">
            <h3 id="about-app-h">This installation</h3>
            <dl className="fields settings-fields" aria-label="This installation">
              <dt>App version</dt>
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
            <HealthStatus />
          </section>
        )}
        <section className="about-section" aria-labelledby="about-updates-h">
          <h3 id="about-updates-h">Updates</h3>
          <p className="muted">
            Studiolo installs updates quietly when it starts. Release notes are published on the
            release page.
          </p>
        </section>
        <section className="about-section" aria-labelledby="about-links-h">
          <h3 id="about-links-h">Links</h3>
          <ul className="about-links" aria-label="Links">
            {LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noreferrer" className="lnk">
                  {link.label}
                </a>
                <span className="muted sm"> {link.hint}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SettingsLayout>
  );
}

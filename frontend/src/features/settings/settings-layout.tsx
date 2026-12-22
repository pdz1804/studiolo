import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "./memory.css";

export function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <section className="plain-v settings-layout" aria-label="Settings">
      <nav className="settings-nav" aria-label="Settings sections">
        <h1 className="view-title">Settings</h1>
        <Link to="/settings" activeOptions={{ exact: true }}>
          Models
        </Link>
        <Link to="/settings/appearance">Appearance</Link>
        <Link to="/settings/memory">Memory</Link>
        <Link to="/settings/agents">Agents &amp; tools</Link>
        <Link to="/settings/connect">Connect an agent</Link>
        <Link to="/settings/usage">Usage &amp; storage</Link>
        <Link to="/settings/about">About</Link>
      </nav>
      <div className="settings-content">{children}</div>
    </section>
  );
}

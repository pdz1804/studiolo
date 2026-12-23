import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "./settings.css";

const GROUPS = [
  {
    label: "Assistant",
    links: [
      { to: "/settings", label: "Models", exact: true },
      { to: "/settings/memory", label: "Memory" },
      { to: "/settings/tools", label: "Tools" },
    ],
  },
  {
    label: "Connect",
    links: [
      { to: "/settings/coding-agents", label: "Coding agents" },
      { to: "/settings/browser", label: "Browser" },
    ],
  },
  {
    label: "This app",
    links: [
      { to: "/settings/appearance", label: "Appearance" },
      { to: "/settings/usage", label: "Usage & budget" },
      { to: "/settings/storage", label: "Storage & search" },
      { to: "/settings/about", label: "About" },
    ],
  },
] as const;

export function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <section className="settings-layout" aria-label="Settings">
      <nav className="settings-nav" aria-label="Settings sections">
        <h1 className="view-title">Settings</h1>
        {GROUPS.flatMap((group) => [
          <p key={group.label} className="settings-nav-group">
            {group.label}
          </p>,
          ...group.links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              activeOptions={"exact" in link ? { exact: link.exact } : undefined}
            >
              {link.label}
            </Link>
          )),
        ])}
      </nav>
      <div className="settings-content">{children}</div>
    </section>
  );
}

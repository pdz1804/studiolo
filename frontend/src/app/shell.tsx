import { Link, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CaptureProvider, useCaptures } from "../features/capture/capture-context";
import { CaptureForm, CaptureStrip } from "../features/capture/capture-form";
import { UploadsProvider } from "../features/chat/attachments";
import { QueueProvider } from "../features/chat/queue-store";
import { FirstRunGuide } from "../features/first-run/first-run-guide";
import { Palette } from "../features/palette/palette";
import { useToReviewCount } from "../features/review/failed-captures-data";
import { AppearanceSync } from "../features/settings/appearance-page";
import { ToastProvider } from "../ui/toast";
import { NAV_ITEMS } from "./nav-items";
import { useLiveEvents } from "./use-live-events";

function NavLinks({ group, label }: { group: "main" | "foot"; label: string }) {
  return (
    <nav className={group === "foot" ? "nav nav-foot" : "nav"} aria-label={label}>
      {NAV_ITEMS.filter((i) => i.group === group).map((item) => (
        <Link
          key={item.to}
          to={item.to}
          activeProps={{ "aria-current": "page" }}
          search={item.to === "/library" ? {} : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

function Topbar({ onSearch }: { onSearch: () => void }) {
  const count = useToReviewCount();
  return (
    <header className="topbar">
      <button type="button" className="search-btn" onClick={onSearch}>
        <span>Search</span> <span className="kbd">Ctrl K</span>
      </button>
      <CaptureForm />
      <Link to="/library" search={{ c: "review" }} className="btn review-btn">
        To review <span className="count">{count ?? "?"}</span>
      </Link>
    </header>
  );
}

function ShellBody() {
  const { refresh } = useCaptures();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const live = useLiveEvents(() => refresh(true));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A file dropped where nothing takes it must not make the browser leave the app to show it.
  useEffect(() => {
    function refuse(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      // Where a page already takes the file, the pointer keeps saying so.
      if (event.type === "dragover" && !event.defaultPrevented) {
        event.dataTransfer.dropEffect = "none";
      }
      event.preventDefault();
    }
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);

  return (
    <div className="app">
      <AppearanceSync />
      <aside className="side">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span className="brand-name">Studiolo</span>
        </div>
        <NavLinks group="main" label="Main" />
        <NavLinks group="foot" label="More" />
        <p className="side-foot">Local only · 127.0.0.1</p>
      </aside>
      <div className="main">
        <Topbar onSearch={() => setPaletteOpen(true)} />
        <FirstRunGuide />
        <CaptureStrip />
        {live === "stopped" && (
          <p className="live-note" role="alert">
            Live updates stopped, so the session may have expired. Reload the page to reconnect. The
            lists refresh every few seconds meanwhile.
          </p>
        )}
        <main className="view">
          <Outlet />
        </main>
        <footer className="credit">
          <span>Studiolo · your notes stay on this computer</span>
          <span>Phu Nguyen — HCMC, VN</span>
        </footer>
      </div>
      <Palette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

export function Shell() {
  return (
    <ToastProvider>
      <CaptureProvider>
        <UploadsProvider>
          <QueueProvider>
            <ShellBody />
          </QueueProvider>
        </UploadsProvider>
      </CaptureProvider>
    </ToastProvider>
  );
}

import { Link, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CaptureProvider, useCaptures } from "../features/capture/capture-context";
import { CaptureForm, CaptureStrip } from "../features/capture/capture-form";
import { useReviewItems } from "../features/library/queries";
import { Palette } from "../features/palette/palette";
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
  const review = useReviewItems();
  const count = review.data?.items.length ?? 0;
  return (
    <header className="topbar">
      <button
        type="button"
        className="search-btn"
        onClick={onSearch}
        aria-label="Search notes and run actions (Ctrl K)"
      >
        <span>Search</span>
        <span className="kbd">Ctrl K</span>
      </button>
      <CaptureForm />
      <Link to="/library" search={{ c: "review" }} className="btn review-btn">
        To review <span className="count">{count}</span>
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

  return (
    <div className="app">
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
        <ShellBody />
      </CaptureProvider>
    </ToastProvider>
  );
}

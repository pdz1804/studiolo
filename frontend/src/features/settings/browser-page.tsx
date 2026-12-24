import { useEffect, useRef, useState } from "react";
import { useToast } from "../../ui/toast";
import { SettingsLayout } from "./settings-layout";
import "./browser.css";

/** The browser bookmarklet: opens a capture for the current http or https page. */
function captureBookmarklet(): string {
  return (
    "javascript:(function(){" +
    "if(location.protocol==='http:'||location.protocol==='https:')" +
    "location.href='studiolo://capture?url='+encodeURIComponent(location.href)" +
    "})()"
  );
}

const CAPTURE_LINK_FORMAT = "studiolo://capture?url={url}";
const COPIED_MS = 1600;

const STEPS = [
  {
    title: "Click the bookmark",
    text: "While you are on any web page.",
  },
  {
    title: "Studiolo opens",
    text: "The address is in the capture field.",
  },
  {
    title: "Press Capture",
    text: "Nothing is saved before this.",
  },
] as const;

export function BrowserPage() {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | undefined>(undefined);
  const toast = useToast();

  useEffect(() => () => window.clearTimeout(resetTimer.current), []);

  async function copyFormat() {
    try {
      await navigator.clipboard.writeText(CAPTURE_LINK_FORMAT);
      setCopied(true);
      window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      toast("Capture link format copied");
    } catch {
      toast("Could not reach the clipboard. Select the format and copy it by hand.");
    }
  }

  return (
    <SettingsLayout>
      <div className="settings-page browser-page">
        <header className="settings-intro">
          <h2 className="settings-title">Browser</h2>
          <p className="muted">Save the page you are reading into Studiolo.</p>
        </header>
        <section
          className="settings-card browser-bookmarklet-card"
          aria-labelledby="browser-bookmarklet-h"
        >
          <h3 id="browser-bookmarklet-h" className="sr">
            Save from your browser
          </h3>
          <a
            id="save-from-browser"
            href="#save-from-browser"
            ref={(node) => {
              if (node) node.setAttribute("href", captureBookmarklet());
            }}
            className="settings-bookmarklet browser-bookmarklet"
            draggable
          >
            Save to Studiolo
          </a>
          <p className="browser-drag">
            <strong>Drag this to your bookmarks bar</strong>
            <span className="muted sm">
              Press Ctrl+Shift+B in your browser if the bar is hidden.
            </span>
          </p>
        </section>
        <ol className="browser-steps" aria-label="How it works">
          {STEPS.map((step, index) => (
            <li key={step.title} className="browser-step">
              <span className="browser-step-num" aria-hidden="true">
                {index + 1}
              </span>
              <h3>{step.title}</h3>
              <p className="muted sm">{step.text}</p>
            </li>
          ))}
        </ol>
        <section className="settings-card browser-capture-card" aria-labelledby="browser-capture-h">
          <div className="browser-capture-copy">
            <h3 id="browser-capture-h">Capture links</h3>
            <p className="muted sm">
              Other apps can open <code className="browser-code">{CAPTURE_LINK_FORMAT}</code>.
            </p>
          </div>
          <button type="button" className="btn" onClick={copyFormat}>
            {copied ? "Copied" : "Copy format"}
          </button>
        </section>
      </div>
    </SettingsLayout>
  );
}
